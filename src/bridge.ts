import { timingSafeEqual } from "node:crypto";
import { ReviewError } from "./errors.ts";
import type { AgentTransport, AgentTransportReply, BridgePromptKind } from "./agent.ts";
import type { PersistedReviewSession, ReviewComment, ReviewDecisionIntent } from "./types.ts";

type VisualPromptKind = "visual.correction" | "visual.capture" | "visual.message";

function isVisual(kind: BridgePromptEvent["kind"] | undefined): kind is VisualPromptKind {
  return kind === "visual.message" || kind === "visual.correction" || kind === "visual.capture";
}

export interface BridgePromptEvent {
  sequence: number;
  id: string;
  type: "agent.prompt";
  kind: BridgePromptKind | VisualPromptKind;
  prompt: string;
  waitingForReviewer?: boolean;
  createdAt: string;
}

export const DEFAULT_FALLBACK_INACTIVITY_MS: Record<BridgePromptKind, number> = {
  "tour.outline": 5 * 60 * 1_000,
  "tour.explanation": 90_000,
  "review.question": 90_000,
  "issue.assessment": 5 * 60 * 1_000,
  "dry-run.plan": 5 * 60 * 1_000,
  "dry-run.trace": 5 * 60 * 1_000,
};

export interface BridgeClosedEvent {
  sequence: number;
  id: string;
  type: "review.closed";
  outcome: "accepted" | "feedback" | "cancelled";
  decision?: ReviewDecisionIntent;
  note?: string;
  comments: ReviewComment[];
  reviewedTree?: string;
  visualFeedback?: import("./visual.ts").VisualFeedback;
  createdAt: string;
}

export type BridgeEvent = BridgePromptEvent | BridgeClosedEvent;

export interface PersistedBridgeTerminalEvent extends BridgeClosedEvent {
  acknowledged: boolean;
}

interface PendingPrompt {
  resolve: (reply: AgentTransportReply) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  fallbackTimer?: ReturnType<typeof setTimeout>;
  fallbackActive?: boolean;
  attachment?: { name: string; content: string };
  progress?: (update: { status: "waiting" | "running"; message: string }) => void;
}

type PersistedPrompt = NonNullable<PersistedReviewSession["bridgePrompts"]>[number];

interface EventLease {
  claimedAt?: number;
  id: string;
  expiresAt: number;
}

export class AttachedAgentBridge implements AgentTransport {
  readonly token: string;
  private sequence = 0;
  private readonly events: BridgeEvent[] = [];
  private readonly pending = new Map<string, PendingPrompt>();
  private readonly promptRecords = new Map<string, PersistedPrompt>();
  private readonly acknowledged = new Set<string>();
  private readonly leases = new Map<string, EventLease>();
  private readonly refreshAuthorized = new Map<string, number>();
  private readonly listeners = new Set<() => void>();
  private disposed = false;
  private terminalEvent?: BridgeClosedEvent;
  private terminalPublished = false;
  private persistCheckpoint?: () => Promise<void>;
  private fallback?: AgentTransport;
  private fallbackFactory?: () => AgentTransport;
  private fallbackResultHandler?: (eventId: string, kind: BridgePromptKind, reply: AgentTransportReply) => Promise<number | undefined>;
  private fallbackInactivityMs = { ...DEFAULT_FALLBACK_INACTIVITY_MS };
  private resolveTerminalAcknowledged!: () => void;
  readonly terminalAcknowledged = new Promise<void>((resolve) => {
    this.resolveTerminalAcknowledged = resolve;
  });

  constructor(
    token: string = crypto.randomUUID(),
    initialSequence = 0,
    terminal?: PersistedBridgeTerminalEvent,
    prompts: PersistedReviewSession["bridgePrompts"] = [],
    leases: PersistedReviewSession["bridgeLeases"] = [],
  ) {
    this.token = token;
    this.sequence = Math.max(initialSequence, terminal?.sequence ?? 0);
    if (terminal) {
      const { acknowledged, ...event } = structuredClone(terminal);
      this.terminalEvent = event;
      this.terminalPublished = true;
      this.disposed = true;
      if (acknowledged) {
        this.acknowledged.add(event.id);
        queueMicrotask(() => this.resolveTerminalAcknowledged());
      } else {
        this.events.push(event);
      }
    }
    for (const record of structuredClone(prompts)) {
      this.promptRecords.set(record.event.id, record);
      if (record.acknowledged) this.acknowledged.add(record.event.id);
      else this.events.push(record.event);
    }
    for (const lease of structuredClone(leases)) this.leases.set(lease.eventId, { id: lease.leaseId, expiresAt: lease.expiresAt, claimedAt: lease.claimedAt });
  }

  setPersistence(callback: () => Promise<void>): void {
    this.persistCheckpoint = callback;
  }

  setFallback(
    transport: AgentTransport,
    inactivityMs?: number | Partial<Record<BridgePromptKind, number>>,
  ): void {
    this.fallback = transport;
    this.fallbackFactory = undefined;
    this.configureFallbackInactivity(inactivityMs);
    for (const eventId of this.pending.keys()) this.armFallback(eventId);
  }

  setFallbackFactory(
    factory: () => AgentTransport,
    inactivityMs?: number | Partial<Record<BridgePromptKind, number>>,
  ): void {
    this.fallbackFactory = factory;
    this.fallback = undefined;
    this.configureFallbackInactivity(inactivityMs);
    for (const eventId of this.pending.keys()) this.armFallback(eventId);
  }

  setFallbackResultHandler(
    handler: (eventId: string, kind: BridgePromptKind, reply: AgentTransportReply) => Promise<number | undefined>,
  ): void {
    this.fallbackResultHandler = handler;
  }

  private configureFallbackInactivity(
    inactivityMs?: number | Partial<Record<BridgePromptKind, number>>,
  ): void {
    this.fallbackInactivityMs = typeof inactivityMs === "number"
      ? Object.fromEntries(Object.keys(DEFAULT_FALLBACK_INACTIVITY_MS).map((kind) => [kind, inactivityMs])) as Record<BridgePromptKind, number>
      : { ...DEFAULT_FALLBACK_INACTIVITY_MS, ...inactivityMs };
  }

  get currentSequence(): number {
    return this.sequence;
  }

  get persistedTerminalEvent(): PersistedBridgeTerminalEvent | undefined {
    if (!this.terminalEvent) return undefined;
    return { ...structuredClone(this.terminalEvent), acknowledged: this.acknowledged.has(this.terminalEvent.id) };
  }

  get persistedPrompts(): NonNullable<PersistedReviewSession["bridgePrompts"]> {
    return structuredClone([...this.promptRecords.values()]);
  }

  get visualProgress() {
    const now = Date.now();
    const progress: Record<string, {stage:"pending"|"received"|"working"; since?:number; followUpStatus?:PersistedPrompt["followUpStatus"]}> = {};
    for (const {event,response,receivedAt,pendingAt,followUpStatus} of this.promptRecords.values()) {
      if (!isVisual(event.kind) || response !== undefined || event.waitingForReviewer) continue;
      const lease = this.leases.get(event.id);
      if (lease && lease.expiresAt > now) progress[event.id] = {stage:"working", since:lease.claimedAt};
      else if (receivedAt !== undefined && (!lease || receivedAt >= lease.expiresAt)) {
        progress[event.id] = {stage:"received", since:receivedAt};
      } else progress[event.id] = {stage:"pending", since:lease?.expiresAt ?? pendingAt ?? Date.parse(event.createdAt)};
      if (followUpStatus) progress[event.id].followUpStatus = followUpStatus;
    }
    return progress;
  }

  get claimedVisualIds(): string[] {
    const now = Date.now();
    return [...this.promptRecords.values()]
      .filter(({event, response}) => isVisual(event.kind) && response === undefined && (this.leases.get(event.id)?.expiresAt ?? 0) > now)
      .map(({event}) => event.id);
  }

  get persistedLeases(): NonNullable<PersistedReviewSession["bridgeLeases"]> {
    return [...this.leases].map(([eventId, lease]) => ({ eventId, leaseId: lease.id, expiresAt: lease.expiresAt, claimedAt: lease.claimedAt }));
  }

  async send(
    prompt: string,
    kind: BridgePromptKind,
    attachment?: { name: string; content: string },
    progress?: (update: { status: "waiting" | "running"; message: string }) => void,
    signal?: AbortSignal,
  ): Promise<AgentTransportReply> {
    if (this.disposed) return Promise.reject(new ReviewError("The review is closed."));
    const restored = [...this.promptRecords.values()].find((record) => (
      !record.committed && record.event.kind === kind && record.event.prompt === prompt && !this.pending.has(record.event.id)
    ));
    if (restored?.response !== undefined) return { message: restored.response, receipt: restored.event.id };
    if (restored) {
      progress?.({ status: this.leases.has(restored.event.id) ? "running" : "waiting", message: this.leases.has(restored.event.id) ? "The triggering agent already claimed this prompt." : "Waiting for the triggering agent to claim this prompt." });
      return this.waitForResponse(restored.event, progress, attachment, signal);
    }
    return this.enqueue(crypto.randomUUID(), prompt, kind, event => {
      progress?.({ status: "waiting", message: "Waiting for the triggering agent to claim this prompt." });
      return this.waitForResponse(event, progress, attachment, signal);
    });
  }

  enqueueVisual(id: string, prompt: string, kind: VisualPromptKind) {
    // Visual requests are durable across restarts and have no in-memory waiter or fallback.
    return this.enqueue(id, prompt, kind, () => undefined);
  }

  private async enqueue<T>(id: string, prompt: string, kind: BridgePromptEvent["kind"], published: (event: BridgePromptEvent) => T) {
    if (this.disposed) throw new ReviewError("The review is closed.");
    const event: BridgePromptEvent = {
      sequence: ++this.sequence,
      id,
      type: "agent.prompt",
      kind,
      prompt,
      createdAt: new Date().toISOString(),
    };
    this.promptRecords.set(id, { event, acknowledged: false, committed: false });
    if (this.persistCheckpoint) {
      try {
        await this.persistCheckpoint();
      } catch (error) {
        this.promptRecords.delete(id);
        throw new ReviewError(`Could not persist the attached-agent event: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (this.disposed) throw new ReviewError("The review is closed.");
    this.events.push(event);
    this.notify();
    return published(event);
  }

  async readVisual(after: number, waitMs: number, signal: AbortSignal) {
    const events = await this.eventsAfter(after, waitMs, signal, false, event =>
      event.type === "review.closed" || (event.sequence > after && (
        this.promptRecords.get(event.id)?.followUpStatus !== undefined ||
        (this.leases.get(event.id)?.expiresAt ?? 0) <= Date.now())));
    // Closed events still use the normal terminal acknowledgement protocol.
    if (events.some(event => event.type === "review.closed")) {
      return this.eventsAfter(after, 0, signal, true, event => event.type === "review.closed");
    }
    // A listener fetched this sequence. Repeated reads must not restart its clock.
    const now = Date.now();
    const changed = new Map<PersistedPrompt,Pick<PersistedPrompt,"receivedAt"|"followUpStatus">>();
    for (const event of events) {
      const record = this.promptRecords.get(event.id);
      const expiry = this.leases.get(event.id)?.expiresAt ?? 0;
      if (!record || record.committed || record.event.sequence !== event.sequence) continue;
      const firstFetch = expiry <= now && (record.receivedAt === undefined || record.receivedAt < expiry);
      if (!firstFetch && record.followUpStatus !== "queued") continue;
      changed.set(record,{receivedAt:record.receivedAt,followUpStatus:record.followUpStatus});
      if (firstFetch) record.receivedAt = now;
      if (record.followUpStatus === "queued") record.followUpStatus = "fetched";
    }
    if (changed.size) {
      try { await this.persistCheckpoint?.(); }
      catch (error) {
        for (const [record,previous] of changed) if (events.some(e => e.id === record.event.id && e.sequence === record.event.sequence)) Object.assign(record,previous);
        throw error;
      }
    }
    return events.map(event => this.promptRecords.get(event.id)?.committed ? {...event, awaitingAck:true} : event);
  }

  async claimVisual(id: string) {
    const [claimed] = await this.eventsAfter(0, 0, undefined, true, event =>
      event.type === "agent.prompt" && isVisual(event.kind) && event.id === id);
    if (!claimed) throw new ReviewError("Request already claimed, waiting for the reviewer or unavailable.");
    return {eventId:id, leaseId:claimed.leaseId, sequence:claimed.sequence, awaitingAck:!!this.promptRecords.get(id)?.committed};
  }

  async transitionVisual(id: string, change: {leaseId:string; pause?:boolean} | {conversation:unknown;followUp?:boolean}) {
    const record = this.promptRecords.get(id);
    if (!record || record.committed || this.disposed || !isVisual(record.event.kind)) throw new ReviewError("Request no longer pending.");
    const event = record.event;
    const before = {...event};
    const lease = this.leases.get(id);
    if ("conversation" in change) {
      if (!!event.waitingForReviewer === !!change.followUp) throw new ReviewError("Conversation status changed.");
      const index = event.prompt.lastIndexOf("\n") + 1;
      const data = JSON.parse(event.prompt.slice(index));
      data.correction.conversation = change.conversation;
      const prompt = event.prompt.slice(0,index) + JSON.stringify(data);
      if (prompt.length > 500000) throw new ReviewError("Conversation too long.");
      event.prompt = prompt;
      event.waitingForReviewer = false;
    } else {
      this.validateVisualReply(id, change.leaseId, !change.pause);
      this.leases.delete(id);
      event.waitingForReviewer = !!change.pause;
    }
    const {pendingAt,receivedAt,followUpStatus} = record;
    if (!event.waitingForReviewer) event.sequence = ++this.sequence;
    if ("conversation" in change && change.followUp) {
      record.followUpStatus = "queued";
    } else {
      delete record.followUpStatus;
      record.pendingAt = Date.now();
      delete record.receivedAt;
    }
    try { await this.persistCheckpoint?.(); }
    catch (error) {
      Object.assign(record,{pendingAt,receivedAt,followUpStatus});
      Object.assign(event,before);
      event.waitingForReviewer = before.waitingForReviewer;
      if (lease) this.leases.set(id,lease);
      throw error;
    }
    this.notify();
  }

  async withdrawVisual(id: string, kind: "visual.capture" | "visual.correction") {
    const record = this.promptRecords.get(id);
    if (record?.event.kind !== kind || record.committed) throw new ReviewError("This request is no longer pending.");
    const lease = this.leases.get(id);
    this.promptRecords.delete(id);
    this.leases.delete(id);
    const index = this.events.findIndex(event => event.id === id);
    if (index >= 0) this.events.splice(index, 1);
    try { await this.persistCheckpoint?.(); }
    catch (error) {
      this.promptRecords.set(id, record);
      if (lease) this.leases.set(id, lease);
      if (index >= 0) this.events.splice(index, 0, record.event);
      this.notify();
      throw error;
    }
  }

  validateVisualReply(eventId: string, leaseId: string, releasing = false) {
    this.requireLease(eventId, leaseId);
    const record = this.promptRecords.get(eventId);
    if (!this.leases.has(eventId) || !record || !isVisual(record.event.kind)) throw new ReviewError("Claim the visual request before replying.");
    if (!releasing && record.followUpStatus === "queued") {
      throw new ReviewError("New reviewer message. Run bridge next --after 0 and read the updated correction before replying. Keep your lease.");
    }
    return record.response;
  }

  private waitForResponse(event: BridgePromptEvent, progress?: PendingPrompt["progress"], attachment?: PendingPrompt["attachment"], signal?: AbortSignal): Promise<AgentTransportReply> {
    const id = event.id;
    return new Promise<AgentTransportReply>((resolve, reject) => {
      const clearPending = () => {
        const pending = this.pending.get(id);
        if (pending?.fallbackTimer) clearTimeout(pending.fallbackTimer);
        if (pending) clearTimeout(pending.timer);
        this.pending.delete(id);
        signal?.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        if (!this.pending.has(id) && this.promptRecords.get(id)?.response !== undefined) return;
        clearPending();
        const index = this.events.findIndex((candidate) => candidate.id === id);
        if (index >= 0) this.events.splice(index, 1);
        this.promptRecords.delete(id);
        this.leases.delete(id);
        void this.persistCheckpoint?.().catch(() => undefined);
        this.notify();
        reject(new ReviewError("The attached-agent request was cancelled."));
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      const timer = setTimeout(() => {
        clearPending();
        const index = this.events.findIndex((candidate) => candidate.id === id);
        if (index >= 0) this.events.splice(index, 1);
        this.promptRecords.delete(id);
        void this.persistCheckpoint?.().catch(() => undefined);
        reject(new Error("The attached agent did not answer within 30 minutes."));
      }, 30 * 60 * 1_000);
      this.pending.set(id, { resolve, reject, timer, progress, attachment });
      signal?.addEventListener("abort", onAbort, { once: true });
      this.armFallback(id);
    });
  }

  private armFallback(eventId: string): void {
    const pending = this.pending.get(eventId);
    const record = this.promptRecords.get(eventId);
    if (!pending || !record || isVisual(record.event.kind) || pending.fallbackActive || (!this.fallback && !this.fallbackFactory)) return;
    if (pending.fallbackTimer) clearTimeout(pending.fallbackTimer);
    pending.fallbackTimer = setTimeout(() => void this.continueWithFallback(eventId), this.fallbackInactivityMs[record.event.kind]);
  }

  private async continueWithFallback(eventId: string): Promise<void> {
    const pending = this.pending.get(eventId);
    const record = this.promptRecords.get(eventId);
    const fallback = this.fallbackFactory?.() ?? this.fallback;
    if (!pending || pending.fallbackActive || !record || isVisual(record.event.kind) || record.response !== undefined || !fallback || this.disposed) return;
    pending.fallbackActive = true;
    if (pending.fallbackTimer) clearTimeout(pending.fallbackTimer);
    pending.fallbackTimer = undefined;
    const index = this.events.findIndex((event) => event.id === eventId);
    if (index >= 0) this.events.splice(index, 1);
    this.leases.delete(eventId);
    pending.progress?.({ status: "running", message: "The triggering agent stopped reporting progress. Continuing automatically with a local fallback agent…" });
    await this.persistCheckpoint?.().catch(() => undefined);
    try {
      const response = await fallback.send(record.event.prompt, record.event.kind, pending.attachment, pending.progress);
      const reply = typeof response === "string" ? { message: response } : response;
      const message = reply.message;
      if (!message.trim()) throw new Error("The fallback agent returned an empty response.");
      if (this.disposed) throw new Error("The review closed before the fallback agent answered.");
      const authorizedGeneration = await this.fallbackResultHandler?.(eventId, record.event.kind, reply);
      if (authorizedGeneration !== undefined) this.refreshAuthorized.set(eventId, authorizedGeneration);
      record.response = message;
      record.acknowledged = true;
      this.acknowledged.add(eventId);
      await this.persistCheckpoint?.();
      clearTimeout(pending.timer);
      this.pending.delete(eventId);
      pending.resolve({ message, receipt: eventId });
    } catch (error) {
      this.pending.delete(eventId);
      this.promptRecords.delete(eventId);
      this.acknowledged.delete(eventId);
      clearTimeout(pending.timer);
      await this.persistCheckpoint?.().catch(() => undefined);
      pending.reject(new Error(`The attached agent stopped responding and the local fallback failed: ${error instanceof Error ? error.message : String(error)}`));
    }
  }

  async respond(eventId: string, message: string, leaseId?: string): Promise<void> {
    if (this.pending.get(eventId)?.fallbackActive) throw new ReviewError("This prompt was abandoned by the attached agent and continued with a local fallback.");
    this.requireLease(eventId, leaseId);
    const record = this.promptRecords.get(eventId);
    const prior = record?.response;
    if (prior !== undefined) {
      if (prior !== message) throw new ReviewError("This bridge event already has a different response.");
      return;
    }
    if (this.disposed) throw new ReviewError("The review is closed.");
    if (!record) throw new ReviewError(`No unanswered bridge event exists with id ${eventId}.`);
    if (!message.trim()) throw new ReviewError("The attached agent response cannot be empty.");
    record.response = message;
    if (isVisual(record.event.kind)) record.committed = true;
    try {
      await this.persistCheckpoint?.();
    } catch (error) {
      record.committed = false;
      record.response = undefined;
      throw error;
    }
    const pending = this.pending.get(eventId);
    if (pending) {
      pending.progress?.({ status: "running", message: "The triggering agent returned a response. Saving it to the tour…" });
      clearTimeout(pending.timer);
      if (pending.fallbackTimer) clearTimeout(pending.fallbackTimer);
      this.pending.delete(eventId);
      pending.resolve({ message, receipt: eventId });
    }
  }

  validateRefresh(eventId: string, leaseId: string): void {
    this.requireLease(eventId, leaseId);
    const record = this.promptRecords.get(eventId);
    if (record?.event.kind !== "review.question") throw new ReviewError("Only a review question may refresh the comparison before responding.");
  }

  authorizeRefresh(eventId: string, leaseId: string, comparisonGeneration: number): void {
    this.validateRefresh(eventId, leaseId);
    this.refreshAuthorized.set(eventId, comparisonGeneration);
  }

  consumeResponseRefreshAuthorization(receipts: string[]): number | undefined {
    for (const eventId of receipts) {
      const generation = this.refreshAuthorized.get(eventId);
      this.refreshAuthorized.delete(eventId);
      if (generation !== undefined) return generation;
    }
    return undefined;
  }

  prepareCommitResponses(receipts: string[]): PersistedPrompt[] {
    const changed: PersistedPrompt[] = [];
    for (const id of new Set(receipts)) {
      const record = this.promptRecords.get(id);
      if (!record) continue;
      if (record.response === undefined || record.committed) continue;
      changed.push(structuredClone(record));
      record.committed = true;
      if (record.acknowledged) this.promptRecords.delete(id);
    }
    return changed;
  }

  rollbackCommitResponses(records: PersistedPrompt[]): void {
    for (const record of records) this.promptRecords.set(record.event.id, structuredClone(record));
  }

  close(outcome: BridgeClosedEvent["outcome"], comments: ReviewComment[], reviewedTree?: string, decision?: BridgeClosedEvent["decision"], note?: string): BridgeClosedEvent {
    const event = this.prepareClose(outcome, comments, reviewedTree, decision, note);
    this.publishClose();
    return event;
  }

  prepareClose(outcome: BridgeClosedEvent["outcome"], comments: ReviewComment[], reviewedTree?: string, decision?: BridgeClosedEvent["decision"], note?: string): BridgeClosedEvent {
    if (this.terminalEvent) {
      if (this.terminalEvent.outcome !== outcome) throw new ReviewError(`The review already closed as ${this.terminalEvent.outcome}.`);
      return structuredClone(this.terminalEvent);
    }
    this.terminalEvent = {
      sequence: ++this.sequence,
      id: crypto.randomUUID(),
      type: "review.closed",
      outcome,
      ...(decision ? { decision } : {}),
      ...(note ? { note } : {}),
      comments: structuredClone(comments),
      ...(reviewedTree ? { reviewedTree } : {}),
      createdAt: new Date().toISOString(),
    };
    this.disposed = true;
    return structuredClone(this.terminalEvent);
  }

  rollbackPreparedClose(eventId: string): void {
    if (!this.terminalEvent || this.terminalPublished || this.terminalEvent.id !== eventId) return;
    this.terminalEvent = undefined;
    this.disposed = false;
  }

  publishClose(): void {
    if (!this.terminalEvent || this.terminalPublished) return;
    this.events.push(this.terminalEvent);
    this.terminalPublished = true;
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      if (pending.fallbackTimer) clearTimeout(pending.fallbackTimer);
      pending.reject(new Error("The review closed before the attached agent answered."));
      this.pending.delete(id);
    }
    this.notify();
  }

  async ack(eventId: string, leaseId?: string): Promise<void> {
    if (this.acknowledged.has(eventId)) return;
    this.requireLease(eventId, leaseId);
    const index = this.events.findIndex((event) => event.id === eventId);
    if (index < 0) throw new ReviewError(`Bridge event does not exist: ${eventId}`);
    const visualPending = this.promptRecords.get(eventId);
    if (!this.disposed && visualPending && isVisual(visualPending.event.kind) && !visualPending.committed) throw new ReviewError("Respond before acknowledging this visual request.");
    if (this.pending.has(eventId)) throw new ReviewError("Answer the prompt before acknowledging it.");
    this.acknowledged.add(eventId);
    const promptRecord = this.promptRecords.get(eventId);
    if (promptRecord) promptRecord.acknowledged = true;
    if (promptRecord?.committed) this.promptRecords.delete(eventId);
    const lease = this.leases.get(eventId);
    this.leases.delete(eventId);
    try {
      await this.persistCheckpoint?.();
    } catch (error) {
      this.acknowledged.delete(eventId);
      if (lease) this.leases.set(eventId, lease);
      if (promptRecord) {
        promptRecord.acknowledged = false;
        this.promptRecords.set(eventId, promptRecord);
      }
      throw error;
    }
    const [event] = this.events.splice(index, 1);
    if (event?.type === "review.closed") this.resolveTerminalAcknowledged();
  }

  async renew(eventId: string, leaseId: string): Promise<void> {
    this.requireLease(eventId, leaseId);
    const previous = this.leases.get(eventId);
    if (!previous) throw new ReviewError("Claim the event before renewing.");
    this.leases.set(eventId, { ...previous, expiresAt: Date.now() + 30 * 60 * 1_000 });
    try {
      await this.persistCheckpoint?.();
    } catch (error) {
      this.leases.set(eventId, previous);
      throw error;
    }
  }

  reportProgress(eventId: string, leaseId: string, message: string): void {
    if (!this.leases.has(eventId)) throw new ReviewError("Claim this bridge prompt before reporting progress.");
    this.requireLease(eventId, leaseId);
    if (!message.trim()) throw new ReviewError("Agent progress cannot be empty.");
    const record = this.promptRecords.get(eventId);
    if (!record || record.response !== undefined) throw new ReviewError("This bridge prompt is no longer active.");
    if (this.pending.get(eventId)?.fallbackActive) throw new ReviewError("This prompt already continued with a local fallback.");
    this.pending.get(eventId)?.progress?.({ status: "running", message });
    this.armFallback(eventId);
  }

  private requireLease(eventId: string, leaseId?: string): void {
    const lease = this.leases.get(eventId);
    if (!lease) return;
    if (!leaseId || lease.id !== leaseId || lease.expiresAt <= Date.now()) {
      throw new ReviewError("This bridge event is leased to a different or expired worker.");
    }
  }

  dispose(reason = "The review server stopped."): void {
    this.disposed = true;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      if (pending.fallbackTimer) clearTimeout(pending.fallbackTimer);
      pending.reject(new Error(reason));
    }
    this.pending.clear();
    this.listeners.forEach((listener) => listener());
    this.listeners.clear();
  }

  async eventsAfter(after: number, waitMs = 0, signal?: AbortSignal, claim = false, accept?: (event: BridgeEvent) => boolean): Promise<Array<BridgeEvent & { leaseId?: string }>> {
    const available = () => {
      const now = Date.now();
      const events = this.events.filter((event) => !(event.type === "agent.prompt" && event.waitingForReviewer) && (!accept || accept(event)) && !(this.disposed && event.type === "agent.prompt" && isVisual(event.kind)) && (
        event.sequence > after || !this.acknowledged.has(event.id)
      ) && (!claim || (this.leases.get(event.id)?.expiresAt ?? 0) <= now));
      if (!claim) return events;
      return events.map((event) => {
        const leaseId = crypto.randomUUID();
        this.leases.set(event.id, { id: leaseId, claimedAt: now, expiresAt: now + 30 * 60 * 1_000 });
        return { ...event, leaseId };
      });
    };
    const current = available();
    if (current.length > 0 || waitMs <= 0 || this.disposed || signal?.aborted) {
      const persisted = await this.persistClaimed(current, claim);
      this.reportClaims(persisted, claim);
      return persisted;
    }

    await new Promise<void>((resolve) => {
      const listener = () => {
        finish();
      };
      const onAbort = () => finish();
      const finish = () => {
        clearTimeout(timer);
        this.listeners.delete(listener);
        signal?.removeEventListener("abort", onAbort);
        resolve();
      };
      const timer = setTimeout(() => {
        finish();
      }, Math.min(waitMs, 55_000));
      this.listeners.add(listener);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    const persisted = await this.persistClaimed(available(), claim);
    this.reportClaims(persisted, claim);
    return persisted;
  }

  private reportClaims(events: Array<BridgeEvent & { leaseId?: string }>, claimed: boolean): void {
    if (!claimed) return;
    for (const event of events) {
      this.pending.get(event.id)?.progress?.({ status: "running", message: "The triggering agent claimed the prompt and is working on it." });
      this.armFallback(event.id);
    }
  }

  private async persistClaimed(events: Array<BridgeEvent & { leaseId?: string }>, claimed: boolean): Promise<Array<BridgeEvent & { leaseId?: string }>> {
    if (!claimed || events.length === 0 || !this.persistCheckpoint) return structuredClone(events);
    try {
      await this.persistCheckpoint();
      return structuredClone(events);
    } catch (error) {
      for (const event of events) {
        const lease = this.leases.get(event.id);
        if (lease?.id === event.leaseId) this.leases.delete(event.id);
      }
      throw error;
    }
  }

  isAuthorized(token: string | null): boolean {
    if (token === null) return false;
    const actual = Buffer.from(token);
    const expected = Buffer.from(this.token);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
    this.listeners.clear();
  }
}

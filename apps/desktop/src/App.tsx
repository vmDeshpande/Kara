import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ApiError, KaraApi, type Approval, type Conversation, type Memory, type MemorySearchResult, type Message, type Model, type Page, type Persona, type Reminder, type ScreenDisplay, type Tool, type Workflow, type WorkflowExecution, type WorkflowNotification, type WorkflowProposal, type InterruptedWorkflow } from "./api/client";
import { ConversationStreamClient, type StreamConnectionState, type StreamEvent } from "./websocket/stream-client";
import { base64ToBlob, captureSelectedDisplay, processScreenshot } from "./vision/capture-provider";
import { BrowserMicrophoneCaptureProvider } from "./voice/browser-capture-provider";
import { BrowserSpeechToTextProvider } from "./voice/browser-speech-provider";
import { BrowserTextToSpeechProvider } from "./voice/browser-tts-provider";
import { KokoroTextToSpeechProvider } from "./voice/kokoro-tts-provider";
import { VoiceProviderManager, type VoiceManagerStatus } from "./voice/voice-provider-manager";
import { DesktopVoiceSessionManager } from "./voice/voice-session-manager";
import { VoiceSettingsPanel } from "./voice/VoiceSettingsPanel";
import { useVoiceSettings } from "./voice/voice-settings";
import type { MicrophoneDevice } from "./voice/types";
import type { StreamImage } from "./websocket/stream-client";
import { BackendInitializationCoordinator, REST_UNREACHABLE_MESSAGE, composerReady } from "./services/backend-initialization";

type Section = "conversation" | "vision" | "voice" | "memories" | "workflows" | "reminders" | "approvals" | "settings";
const MEMORY_PAGE_SIZE = 50;
interface Run { readonly requestId: string; readonly text: string; readonly status: "streaming" | "waiting"; readonly activities: readonly { readonly kind: string; readonly label: string }[]; }
const api = new KaraApi();
const stream = new ConversationStreamClient();
const voiceCapture = new BrowserMicrophoneCaptureProvider();
const voiceStt = new BrowserSpeechToTextProvider();
const browserTts = new BrowserTextToSpeechProvider();
const kokoroTts = new KokoroTextToSpeechProvider();
const voiceTts = new VoiceProviderManager(kokoroTts, browserTts, "kokoro");
const voiceSession = new DesktopVoiceSessionManager(voiceCapture, voiceStt, voiceTts);

export function App() {
  const [section, setSection] = useState<Section>("conversation");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [conversations, setConversations] = useState<readonly Conversation[]>([]);
  const [activeId, setActiveId] = useState<string>();
  const [messages, setMessages] = useState<readonly Message[]>([]);
  const [runs, setRuns] = useState<Readonly<Record<string, Run>>>({});
  const runsRef = useRef(runs); runsRef.current = runs;
  const [connection, setConnection] = useState<StreamConnectionState>("connecting");
  const [approvals, setApprovals] = useState<readonly Approval[]>([]);
  const [tools, setTools] = useState<readonly Tool[]>([]);
  const [memories, setMemories] = useState<readonly Memory[]>([]);
  const [memoryQuery, setMemoryQuery] = useState("");
  const [activeMemoryQuery, setActiveMemoryQuery] = useState("");
  const [memoryState, setMemoryState] = useState<Memory["state"]>("active");
  const [memoryOffset, setMemoryOffset] = useState(0);
  const [memoryHasMore, setMemoryHasMore] = useState(false);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memoryError, setMemoryError] = useState<string>();
  const [memoryEditor, setMemoryEditor] = useState<Memory | "new" | undefined>();
  const [memoryDetailId, setMemoryDetailId] = useState<string>();
  const [memorySaving, setMemorySaving] = useState(false);
  const [memoryDeletingId, setMemoryDeletingId] = useState<string>();
  const memoryRequestId = useRef(0);
  const [models, setModels] = useState<readonly Model[]>([]);
  const [activeModelId, setActiveModelId] = useState<string>();
  const [persona, setPersona] = useState<Persona>();
  const [backend, setBackend] = useState<{ status: string; dependencies: { database: string; providersConfigured: number } }>();
  const [restReady, setRestReady] = useState(false);
  const [restInitializing, setRestInitializing] = useState(false);
  const restReadyRef = useRef(false);
  restReadyRef.current = restReady;
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [visual, setVisual] = useState<{ readonly conversationId: string; readonly image: StreamImage; readonly previewUrl: string }>();
  const [captureBusy, setCaptureBusy] = useState(false);
  const [captureStatus, setCaptureStatus] = useState<{ enabled: boolean; provider: string; nativeWindowsSupported: boolean }>();
  const [displays, setDisplays] = useState<readonly ScreenDisplay[]>([]);
  const [selectedDisplayId, setSelectedDisplayId] = useState("primary");
  const [captureError, setCaptureError] = useState<string>();
  const captureController = useRef<AbortController | undefined>(undefined);
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceSpeaking, setVoiceSpeaking] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceError, setVoiceError] = useState<string>();
  const [voiceNotice, setVoiceNotice] = useState<string>();
  const [microphones, setMicrophones] = useState<readonly MicrophoneDevice[]>([]);
  const [microphoneId, setMicrophoneId] = useState<string>();
  const [voiceSettings, updateVoiceSettings] = useVoiceSettings();
  const [transcriptionPreview, setTranscriptionPreview] = useState("");
  const [voiceStatus, setVoiceStatus] = useState<{ enabled: boolean; maxRecordingMs: number; maxAudioBytes: number; language?: string; speechSpeed: number; sttProviderId?: string }>();
  const [voiceEngineStatus, setVoiceEngineStatus] = useState<VoiceManagerStatus>();
  const [workflows, setWorkflows] = useState<readonly Workflow[]>([]);
  const [reminders, setReminders] = useState<readonly Reminder[]>([]);
  const [notifications, setNotifications] = useState<readonly WorkflowNotification[]>([]);
  const [workflowExecutions, setWorkflowExecutions] = useState<Readonly<Record<string, readonly WorkflowExecution[]>>>({});
  const [workflowProposals, setWorkflowProposals] = useState<readonly WorkflowProposal[]>([]);
  const [interruptedWorkflows, setInterruptedWorkflows] = useState<readonly InterruptedWorkflow[]>([]);
  const [workflowBusy, setWorkflowBusy] = useState<Readonly<Record<string, boolean>>>({});
  const [reminderBusy, setReminderBusy] = useState<Readonly<Record<string, boolean>>>({});
  const [approvalBusy, setApprovalBusy] = useState<Readonly<Record<string, boolean>>>({});
  const activeIdRef = useRef(activeId); activeIdRef.current = activeId;
  const conversationsRef = useRef(conversations); conversationsRef.current = conversations;
  const messageEnd = useRef<HTMLDivElement>(null);
  const activeConversation = useMemo(() => conversations.find((conversation) => conversation.id === activeId), [conversations, activeId]);
  const activeRun = activeId ? runs[activeId] : undefined;

  const refreshConversations = useCallback(async () => { const page = await api.conversations(); setConversations(page.items); return page.items; }, []);
  const refreshApprovals = useCallback(async () => setApprovals(await api.approvals()), []);
  const loadMessages = useCallback(async (id: string) => { const page = await api.messages(id); if (activeIdRef.current === id) setMessages(page.items); }, []);
  const restInitialization = useRef<BackendInitializationCoordinator<{
    readonly backend: { status: string; dependencies: { database: string; providersConfigured: number } };
    readonly tools: readonly Tool[];
    readonly approvals: readonly Approval[];
    readonly conversations: Page<Conversation>;
  }> | undefined>(undefined);
  if (!restInitialization.current) {
    restInitialization.current = new BackendInitializationCoordinator({
      run: async () => {
        const [backend, tools, approvals, conversations] = await Promise.all([
          api.health(),
          api.tools(),
          api.approvals(),
          api.conversations(),
        ]);
        return { backend, tools, approvals, conversations };
      },
      onStart: () => setRestInitializing(true),
      onSuccess: ({ backend, tools, approvals, conversations }) => {
        restReadyRef.current = true;
        setRestReady(true);
        setRestInitializing(false);
        setBackend(backend);
        setTools(tools);
        setApprovals(approvals);
        setConversations(conversations.items);
        const chosen = conversations.items.find((row) => row.id === activeIdRef.current) ?? conversations.items[0];
        setActiveId(chosen?.id);
        setMessages([]);
        setError((current) => current === REST_UNREACHABLE_MESSAGE ? undefined : current);
      },
      onFailure: (cause) => {
        restReadyRef.current = false;
        setRestReady(false);
        setRestInitializing(false);
        setError(errorMessage(cause));
      },
    });
  }
  useEffect(() => {
    restInitialization.current?.activate();
    stream.connect();
    void restInitialization.current?.initialize();
    const stopState = stream.subscribeState((state) => {
      setConnection(state);
      if (state === "connected" && !restReadyRef.current) {
        restInitialization.current?.activate();
        void restInitialization.current?.initialize(true);
      }
      if ((state === "error" || state === "disconnected") && Object.keys(runsRef.current).length > 0) {
        const interrupted = Object.keys(runsRef.current);
        setRuns({}); runsRef.current = {};
        setNotice("The connection was interrupted. Active responses cannot be resumed; check the conversation history before sending again.");
        for (const id of interrupted) void api.messages(id).then((page) => { if (activeIdRef.current === id) setMessages(page.items); }).catch(() => undefined);
      }
    });
    const stopEvents = stream.subscribe((event) => handleStreamEvent(event));
    return () => { restInitialization.current?.dispose(); stopEvents(); stopState(); stream.close(); };
  }, [refreshApprovals, refreshConversations]);
  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const scheduleRetry = () => {
      if (stopped) return;
      timer = window.setTimeout(() => {
        if (stopped || restReadyRef.current) return;
        restInitialization.current?.activate();
        void restInitialization.current?.initialize(true).finally(() => {
          if (!stopped && !restReadyRef.current) scheduleRetry();
        });
      }, 5_000);
    };
    scheduleRetry();
    return () => {
      stopped = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);
  useEffect(() => {
    if (connection === "connected") return;
    const timer = window.setInterval(() => {
      stream.connect();
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [connection]);
  useEffect(() => { if (!activeId) { setMessages([]); return; } void loadMessages(activeId).catch((cause: unknown) => setError(errorMessage(cause))); }, [activeId, loadMessages]);
  useEffect(() => { if (visual && visual.conversationId !== activeId) { URL.revokeObjectURL(visual.previewUrl); setVisual(undefined); } }, [activeId, visual]);
  useEffect(() => { if (section === "settings") void Promise.all([api.models().then(setModels), api.activeModel().then((active) => setActiveModelId(active.modelId ?? undefined)), api.persona().then(setPersona), api.health().then(setBackend)]).catch((cause: unknown) => setError(errorMessage(cause))); }, [section]);
  useEffect(() => { if (section === "vision") void refreshScreenDisplays(); }, [section]);
  useEffect(() => {
    if (section !== "voice") return;
    void Promise.all([
      api.requestVoiceStatus(),
      voiceSession.devices(),
    ]).then(([status, devices]) => {
      setVoiceStatus(status);
      setMicrophones(devices);
      if (status.language) updateVoiceSettings({ language: status.language });
      if (voiceSettings.provider === "browser") updateVoiceSettings({ rate: status.speechSpeed });
    }).catch((cause: unknown) => setVoiceError(errorMessage(cause)));
  }, [section, voiceSettings.provider]);
  useEffect(() => { void voiceTts.setPreferred(voiceSettings.provider); }, [voiceSettings.provider]);
  useEffect(() => {
    if (section !== "voice") return;
    let active = true;
    const poll = async (): Promise<void> => {
      if (voiceSettings.provider === "kokoro") await voiceTts.refresh();
      const status = await voiceTts.getStatus();
      if (active) setVoiceEngineStatus(status);
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 5_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [section, voiceSettings.provider]);
  useEffect(() => { if (section === "memories") void loadMemoryPage(true, activeMemoryQuery, memoryState); }, [section, activeMemoryQuery, memoryState]);
  useEffect(() => {
    if (section !== "workflows" && section !== "reminders") return;
    void Promise.all([api.workflows(), api.reminders(), api.notifications(), api.workflowProposals(), api.interruptedWorkflows()])
      .then(([workflowPage, reminderPage, notificationPage, proposalPage, interruptedPage]) => { setWorkflows(workflowPage.items); setReminders(reminderPage.items); setNotifications(notificationPage.items); setWorkflowProposals(proposalPage.items); setInterruptedWorkflows(interruptedPage.items); })
      .catch((cause: unknown) => setError(errorMessage(cause)));
  }, [section]);
  useEffect(() => { messageEnd.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, activeRun?.text]);

  function handleStreamEvent(event: StreamEvent): void {
    if (event.type === "approval.required") { void refreshApprovals(); return; }
    const targetId = event.conversationId;
    if (!targetId) return;
    const current = runsRef.current[targetId];
    if (!current || current.requestId !== event.requestId) return;
    if (event.type === "assistant.delta") updateRun(targetId, (run) => ({ ...run, text: run.text + event.text }));
    else if (event.type === "tool.call.started") updateRun(targetId, (run) => ({ ...run, activities: [...run.activities, { kind: "tool", label: `Using ${event.toolName}` }] }));
    else if (event.type === "tool.execution.status") updateRun(targetId, (run) => ({ ...run, activities: [...run.activities, { kind: "status", label: `Tool ${event.status}` }] }));
    else if (event.type === "tool.result.available") updateRun(targetId, (run) => ({ ...run, activities: [...run.activities, { kind: "result", label: `${event.toolName} finished` }] }));
    else if (event.type === "assistant.completed") {
      deleteRun(targetId);
      if (voiceSettings.autoSpeak && event.message && typeof event.message === "object" && "content" in event.message && typeof (event.message as { content?: unknown }).content === "string") {
        void speakResponse((event.message as { content: string }).content);
      }
      void api.messages(targetId).then((page) => { if (activeIdRef.current === targetId) setMessages(page.items); }).then(() => refreshConversations()).catch((cause: unknown) => setError(errorMessage(cause)));
    } else if (event.type === "cancelled") {
      deleteRun(targetId);
      setNotice("Response cancelled. This interrupted response cannot be resumed.");
      void loadMessages(targetId);
    } else if (event.type === "error") {
      deleteRun(targetId); setError(event.message); void loadMessages(targetId);
    }
  }
  function updateRun(id: string, update: (run: Run) => Run): void { setRuns((current) => { const run = current[id]; if (!run) return current; const next = { ...current, [id]: update(run) }; runsRef.current = next; return next; }); }
  function deleteRun(id: string): void { setRuns((current) => { const next = { ...current }; delete next[id]; runsRef.current = next; return next; }); }

  async function createConversation(): Promise<void> {
    setBusy(true); setError(undefined);
    try { const conversation = await api.createConversation(); setConversations((current) => [conversation, ...current]); setActiveId(conversation.id); setMessages([]); setSection("conversation"); }
    catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  }
  async function chooseConversation(id: string): Promise<void> { setActiveId(id); setSection("conversation"); setError(undefined); }
  async function removeConversation(id: string): Promise<void> {
    setBusy(true); setError(undefined);
    try { await api.deleteConversation(id); const remaining = conversationsRef.current.filter((conversation) => conversation.id !== id); setConversations(remaining); if (activeIdRef.current === id) { setActiveId(remaining[0]?.id); setMessages([]); } }
    catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  }
  async function sendMessage(event?: FormEvent): Promise<void> {
    event?.preventDefault(); const content = draft.trim(); const id = activeId; const attachment = visual?.conversationId === id ? visual : undefined;
    if (!id || (!content && !attachment) || runsRef.current[id]) return;
    if (connection !== "connected") { setError("The stream is disconnected. Reconnect before sending; messages are not resent automatically."); return; }
    if (!restReadyRef.current) { setError("REST initialization is not complete. Kara will retry automatically when the backend is available."); return; }
    setDraft(""); setError(undefined); setNotice(undefined);
    if (!attachment && /\b(remind me|create (a )?(reminder|workflow)|cancel (a )?workflow|disable (a )?workflow|enable (a )?workflow|every (sunday|monday|tuesday|wednesday|thursday|friday|saturday)|scheduled workflow)\b/i.test(content)) {
      try {
        const interpreted = await api.interpretWorkflowRequest(content, Intl.DateTimeFormat().resolvedOptions().timeZone, id);
        if (interpreted.proposal) {
          setWorkflowProposals((current) => [interpreted.proposal!, ...current]);
          setSection(interpreted.proposal.kind.includes("reminder") ? "reminders" : "workflows");
          setNotice("Proposal created. Review and explicitly confirm or reject it before persistence.");
          return;
        }
        setNotice("The request was recognized but needs clarification before a proposal can be created.");
        return;
      } catch (cause) { setError(errorMessage(cause)); return; }
    }
    const requestId = `kara_${crypto.randomUUID().replaceAll("-", "")}`;
    const user: Message = { id: `local_user_${requestId}`, role: "user", content, sequence: messages.length + 1, timestamp: new Date().toISOString() };
    setMessages((current) => [...current, user]);
    const run: Run = { requestId, text: "", status: "streaming", activities: [] };
    setRuns((current) => { const next = { ...current, [id]: run }; runsRef.current = next; return next; });
    try { stream.send(id, content, requestId, attachment ? [attachment.image] : undefined); if (attachment) { URL.revokeObjectURL(attachment.previewUrl); setVisual(undefined); } }
    catch (cause) { deleteRun(id); setError(errorMessage(cause)); }
  }
  function cancelActive(): void { if (activeId && activeRun) { stream.cancel(activeRun.requestId); updateRun(activeId, (run) => ({ ...run, status: "waiting" })); } }
  async function decide(id: string, action: "approve" | "deny"): Promise<void> {
    setApprovalBusy((current) => ({ ...current, [id]: true })); setError(undefined); setNotice(undefined);
    try { const result = await api.decideApproval(id, action); setNotice(`Approval ${result.decision}.`); await refreshApprovals(); }
    catch (cause) { const message = cause instanceof ApiError && cause.code === "APPROVAL_NOT_PENDING" ? "This approval expired or was already decided. The pending list has been refreshed." : errorMessage(cause); setError(message); await refreshApprovals().catch(() => undefined); }
    finally { setApprovalBusy((current) => ({ ...current, [id]: false })); }
  }
  function onComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void sendMessage(); } }
  async function startVoiceCapture(): Promise<void> {
    if (!activeId) { setVoiceError("Select or create a conversation before starting voice."); return; }
    setVoiceError(undefined); setVoiceNotice(undefined); setTranscriptionPreview(""); setVoiceBusy(true);
    try {
      await voiceSession.start(microphoneId, voiceSettings.language, voiceStatus?.maxRecordingMs ?? 60_000);
      setVoiceRecording(true); setVoiceNotice("Recording started. Press Stop to transcribe.");
    } catch (cause) { setVoiceError(cause instanceof Error ? cause.message : "Microphone capture failed."); }
    finally { setVoiceBusy(false); }
  }
  async function finishVoiceCapture(): Promise<void> {
    setVoiceBusy(true); setVoiceError(undefined);
    try {
      const result = await voiceSession.finish();
      setVoiceRecording(false);
      setTranscriptionPreview(result.transcript);
      if (!result.transcript) { setVoiceError("No speech was recognized. Try again or check microphone access."); return; }
      submitVoiceTranscription(result.transcript);
    } catch (cause) { setVoiceRecording(false); setVoiceError(cause instanceof Error ? cause.message : "Transcription failed."); }
    finally { setVoiceBusy(false); }
  }
  function cancelVoiceCapture(): void {
    voiceSession.cancel();
    setVoiceRecording(false);
    setTranscriptionPreview("");
    setVoiceNotice("Voice recording cancelled.");
  }
  function submitVoiceTranscription(text: string): void {
    const id = activeId;
    if (!id || !text.trim() || runsRef.current[id]) return;
    if (connection !== "connected") { setVoiceError("The stream is disconnected. Reconnect before sending voice."); return; }
    if (!restReadyRef.current) { setVoiceError("REST initialization is not complete. Kara will retry automatically."); return; }
    const requestId = `kara_${crypto.randomUUID().replaceAll("-", "")}`;
    setMessages((current) => [...current, { id: `local_voice_${requestId}`, role: "user", content: text.trim(), sequence: messages.length + 1, timestamp: new Date().toISOString() }]);
    const voiceRun: Run = { requestId, text: "", status: "streaming", activities: [] };
    setRuns((current) => { const next = { ...current, [id]: voiceRun }; runsRef.current = next; return next; });
    try { stream.send(id, text.trim(), requestId); }
    catch (cause) { deleteRun(id); setVoiceError(errorMessage(cause)); }
  }
  async function speakResponse(text: string): Promise<void> {
    if (!text.trim()) return;
    setVoiceSpeaking(true); setVoiceError(undefined);
    try { await voiceSession.speak(text, { voiceId: voiceSettings.voiceId, speed: voiceSettings.rate, language: voiceSettings.language, pitch: voiceSettings.pitch, volume: voiceSettings.volume }); }
    catch (cause) { setVoiceError(cause instanceof Error ? cause.message : "Speech playback failed."); }
    finally { setVoiceSpeaking(false); }
  }
  function stopSpeaking(): void { voiceSession.stopSpeaking(); setVoiceSpeaking(false); setVoiceNotice("Speech playback stopped."); }
  async function refreshWorkflowData(): Promise<void> {
    const [workflowPage, reminderPage, notificationPage, proposalPage, interruptedPage] = await Promise.all([api.workflows(), api.reminders(), api.notifications(), api.workflowProposals(), api.interruptedWorkflows()]);
    setWorkflows(workflowPage.items); setReminders(reminderPage.items); setNotifications(notificationPage.items); setWorkflowProposals(proposalPage.items); setInterruptedWorkflows(interruptedPage.items);
  }
  async function createSimpleReminder(): Promise<void> {
    const title = window.prompt("Reminder title");
    if (!title?.trim()) return;
    const dueAt = window.prompt("Due date and time (ISO 8601, for example 2027-01-02T19:00:00+05:30)");
    if (!dueAt) return;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    setError(undefined);
    try { await api.createReminder({ title: title.trim(), dueAt, timezone }); await refreshWorkflowData(); setNotice("Reminder created."); }
    catch (cause) { setError(errorMessage(cause)); }
  }
  async function completeReminder(id: string): Promise<void> {
    setReminderBusy((current) => ({ ...current, [id]: true }));
    try { await api.completeReminder(id); await refreshWorkflowData(); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setReminderBusy((current) => ({ ...current, [id]: false })); }
  }
  async function deleteReminder(id: string): Promise<void> {
    setReminderBusy((current) => ({ ...current, [id]: true }));
    try { await api.deleteReminder(id); await refreshWorkflowData(); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setReminderBusy((current) => ({ ...current, [id]: false })); }
  }
  async function createSimpleWorkflow(): Promise<void> {
    const name = window.prompt("Workflow name");
    if (!name?.trim()) return;
    const toolName = window.prompt("First tool name (for example calculator)");
    if (!toolName?.trim()) return;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    setError(undefined);
    try {
      await api.createWorkflow({ name: name.trim(), timezone, steps: [{ id: "step-1", toolName: toolName.trim(), input: {} }] });
      await refreshWorkflowData(); setNotice("Workflow created.");
    } catch (cause) { setError(errorMessage(cause)); }
  }
  async function runWorkflow(id: string): Promise<void> {
    setWorkflowBusy((current) => ({ ...current, [id]: true }));
    try { await api.runWorkflow(id); await refreshWorkflowData(); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setWorkflowBusy((current) => ({ ...current, [id]: false })); }
  }
  async function cancelWorkflow(id: string): Promise<void> {
    setWorkflowBusy((current) => ({ ...current, [id]: true }));
    try { await api.cancelWorkflow(id); await refreshWorkflowData(); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setWorkflowBusy((current) => ({ ...current, [id]: false })); }
  }
  async function selectModel(modelId: string): Promise<void> {
    setBusy(true); setError(undefined);
    try {
      const result = await api.selectActiveModel(modelId);
      setActiveModelId(result.modelId);
      setNotice(`Active model set to ${result.model.displayName}.`);
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  async function confirmProposal(id: string): Promise<void> {
    setWorkflowBusy((current) => ({ ...current, [id]: true }));
    try { await api.confirmWorkflowProposal(id); await refreshWorkflowData(); setNotice("Proposal confirmed and persisted."); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setWorkflowBusy((current) => ({ ...current, [id]: false })); }
  }
  async function rejectProposal(id: string): Promise<void> {
    setWorkflowBusy((current) => ({ ...current, [id]: true }));
    try { await api.rejectWorkflowProposal(id); await refreshWorkflowData(); setNotice("Proposal rejected."); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setWorkflowBusy((current) => ({ ...current, [id]: false })); }
  }
  async function acknowledgeInterrupted(id: string): Promise<void> {
    try { await api.acknowledgeInterruptedWorkflow(id); await refreshWorkflowData(); setNotice("Interrupted workflow acknowledged."); }
    catch (cause) { setError(errorMessage(cause)); }
  }
  async function rerunInterrupted(id: string): Promise<void> {
    setWorkflowBusy((current) => ({ ...current, [id]: true }));
    try { await api.rerunWorkflowSafely(id); await refreshWorkflowData(); setNotice("Safe workflow rerun started."); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setWorkflowBusy((current) => ({ ...current, [id]: false })); }
  }
  async function refreshScreenDisplays(): Promise<void> {
    setCaptureError(undefined);
    try {
      const status = await api.screenCaptureStatus();
      setCaptureStatus(status);
      if (status.enabled) {
        const result = await api.screenDisplays();
        setDisplays(result.displays);
        if (result.displays.length && !result.displays.some((display) => display.id === selectedDisplayId)) {
          setSelectedDisplayId(result.displays.find((display) => display.primary)?.id ?? "primary");
        }
      }
    } catch (cause) {
      setCaptureStatus(undefined);
      setCaptureError(errorMessage(cause));
    }
  }
  async function captureScreen(): Promise<void> {
    if (!activeId) { setError("Start or select a conversation before capturing a screen."); return; }
    setCaptureBusy(true); setCaptureError(undefined); setError(undefined);
    const controller = new AbortController();
    captureController.current = controller;
    try {
      let blob: Blob;
      if (captureStatus?.enabled && captureStatus.nativeWindowsSupported) {
        const result = await api.captureScreen({ displayId: selectedDisplayId, format: "image/jpeg", maxDimension: 2560, quality: 82 }, controller.signal);
        blob = base64ToBlob(result.image.data, result.image.mediaType);
      } else {
        blob = await captureSelectedDisplay(undefined, controller.signal);
      }
      const image = await processScreenshot(blob);
      if (visual) URL.revokeObjectURL(visual.previewUrl);
      setVisual({ conversationId: activeId, image, previewUrl: URL.createObjectURL(blob) });
      setNotice("Screenshot captured locally. It will be sent only when you submit a message.");
    } catch (cause) {
      if (controller.signal.aborted) setCaptureError("Screen capture was cancelled.");
      else setCaptureError(cause instanceof Error ? cause.message : "Screen capture failed.");
    } finally {
      setCaptureBusy(false);
      captureController.current = undefined;
    }
  }

  async function loadMemoryPage(reset: boolean, query = activeMemoryQuery, state = memoryState): Promise<void> {
    const offset = reset ? 0 : memoryOffset;
    const requestId = ++memoryRequestId.current;
    setMemoryLoading(true); setMemoryError(undefined);
    try {
      const rows = query.trim()
        ? (await api.searchMemories(query.trim(), { limit: MEMORY_PAGE_SIZE, offset, state })).map((result: MemorySearchResult) => result.memory)
        : await api.memories({ limit: MEMORY_PAGE_SIZE, offset, state });
      if (requestId !== memoryRequestId.current) return;
      setMemories((current) => reset ? rows : [...current, ...rows]);
      setMemoryOffset(offset + rows.length);
      setMemoryHasMore(rows.length === MEMORY_PAGE_SIZE);
    } catch (cause) { if (requestId === memoryRequestId.current) setMemoryError(errorMessage(cause)); }
    finally { if (requestId === memoryRequestId.current) setMemoryLoading(false); }
  }
  function submitMemorySearch(event: FormEvent): void { event.preventDefault(); const query = memoryQuery.trim(); if (query === activeMemoryQuery) void loadMemoryPage(true, query); else setActiveMemoryQuery(query); }
  async function saveMemory(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const category = String(form.get("category")) as Memory["category"];
    const content = String(form.get("content") ?? "").trim();
    const tags = String(form.get("tags") ?? "").split(",").map((tag) => tag.trim()).filter(Boolean);
    const importance = Number(form.get("importance"));
    const confidence = Number(form.get("confidence"));
    setMemorySaving(true); setMemoryError(undefined);
    try {
      let duplicate = false;
      if (memoryEditor === "new") duplicate = (await api.createMemory({ category, content, tags, importance, confidence })).duplicate;
      else if (memoryEditor) await api.updateMemory(memoryEditor.id, { category, content, tags, importance, confidence });
      setMemoryEditor(undefined);
      await loadMemoryPage(true);
      setNotice(memoryEditor === "new" ? duplicate ? "A matching active memory already exists; no duplicate was added." : "Memory saved." : "Memory updated.");
    } catch (cause) { setMemoryError(errorMessage(cause)); }
    finally { setMemorySaving(false); }
  }
  async function deleteMemory(memory: Memory): Promise<void> {
    if (!confirmMemoryDeletion(memory, (message) => window.confirm(message))) return;
    setMemoryDeletingId(memory.id); setMemoryError(undefined);
    try { await api.deleteMemory(memory.id); setMemoryDetailId(undefined); setNotice("Memory deleted."); await loadMemoryPage(true); }
    catch (cause) { setMemoryError(errorMessage(cause)); }
    finally { setMemoryDeletingId(undefined); }
  }

  return <div className="app-shell">
    <aside className={mobileMenuOpen ? "sidebar mobile-open" : "sidebar"}>
      <div className="brand"><div className="brand-mark">k</div><div><strong>Kara</strong><small>PERSONAL ASSISTANT</small></div></div>
      <button className="new-chat" onClick={() => { setMobileMenuOpen(false); void createConversation(); }} disabled={busy}><span>＋</span> New conversation</button>
      <div className="side-label">WORKSPACE</div>
      <nav className="primary-nav" aria-label="Workspace">
        <button className={section === "conversation" ? "nav-item active" : "nav-item"} onClick={() => { setSection("conversation"); setMobileMenuOpen(false); }}><Glyph name="chat" /> Conversations</button>
        <button className={section === "vision" ? "nav-item active" : "nav-item"} onClick={() => { setSection("vision"); setMobileMenuOpen(false); }}><Glyph name="vision" /> Observe screen</button>
        <button className={section === "voice" ? "nav-item active" : "nav-item"} onClick={() => { setSection("voice"); setMobileMenuOpen(false); }}><Glyph name="vision" /> Voice</button>
        <button className={section === "memories" ? "nav-item active" : "nav-item"} onClick={() => { setSection("memories"); setMobileMenuOpen(false); }}><Glyph name="memory" /> Memories</button>
        <button className={section === "workflows" ? "nav-item active" : "nav-item"} onClick={() => { setSection("workflows"); setMobileMenuOpen(false); }}><Glyph name="spark" /> Workflows</button>
        <button className={section === "reminders" ? "nav-item active" : "nav-item"} onClick={() => { setSection("reminders"); setMobileMenuOpen(false); }}><Glyph name="memory" /> Reminders</button>
        <button className={section === "approvals" ? "nav-item active" : "nav-item"} onClick={() => { setSection("approvals"); setMobileMenuOpen(false); void refreshApprovals(); }}><Glyph name="shield" /> Approvals {approvals.length > 0 && <span className="badge">{approvals.length}</span>}</button>
        <button className={section === "settings" ? "nav-item active" : "nav-item"} onClick={() => { setSection("settings"); setMobileMenuOpen(false); }}><Glyph name="settings" /> Settings</button>
      </nav>
      <div className="history-heading"><span>RECENT</span><span>{conversations.length}</span></div>
      <div className="conversation-list" aria-label="Conversation history">
        {conversations.map((conversation) => <div className={conversation.id === activeId ? "conversation-row selected" : "conversation-row"} key={conversation.id}>
          <button className="conversation-select" title={conversation.title ?? "Untitled conversation"} onClick={() => { setMobileMenuOpen(false); void chooseConversation(conversation.id); }}><Glyph name="chat" /><span>{conversation.title || "New conversation"}</span></button>
          <button className="delete-chat" aria-label={`Delete ${conversation.title || "conversation"}`} disabled={busy || !!runs[conversation.id]} onClick={() => void removeConversation(conversation.id)}>×</button>
        </div>)}
        {conversations.length === 0 && <p className="empty-history">Your conversations will show up here.</p>}
      </div>
      <div className="sidebar-bottom"><ConnectionDot state={connection} /><span>{connectionLabel(connection, restReady, restInitializing)}</span><button className="icon-button reconnect" aria-label="Reconnect to backend" onClick={() => { stream.connect(); restInitialization.current?.activate(); void restInitialization.current?.initialize(true); }} title="Reconnect">↻</button></div>
    </aside>

    {mobileMenuOpen && <button className="mobile-backdrop" aria-label="Close navigation" onClick={() => setMobileMenuOpen(false)} />}
    <main className="main-panel">
      <header className="topbar"><button className="mobile-brand" aria-label="Open navigation" onClick={() => setMobileMenuOpen((open) => !open)}><span className="brand-mark">k</span><strong>Kara</strong><span className="menu-glyph">☰</span></button><div className="top-context">{section === "conversation" ? activeConversation?.title || "A quiet place to think" : section === "approvals" ? "Tool approvals" : section === "memories" ? "Memory library" : section === "workflows" ? "Personal workflows" : section === "reminders" ? "Reminders" : section === "voice" ? "Voice conversation" : section === "vision" ? "Visual observation" : "Settings"}</div><div className="top-status"><ConnectionDot state={connection} /><span>{connectionLabel(connection, restReady, restInitializing)}</span></div></header>
      {error && <div className="alert error-alert" role="alert"><span>{error}</span><button onClick={() => setError(undefined)} aria-label="Dismiss error">×</button></div>}
      {notice && <div className="alert notice-alert" role="status"><span>{notice}</span><button onClick={() => setNotice(undefined)} aria-label="Dismiss notice">×</button></div>}
      {section === "conversation" && <>
        <div className="conversation-scroll" aria-live="polite">
          {!activeId ? <Welcome onCreate={() => void createConversation()} disabled={busy} /> : messages.length === 0 && !activeRun ? <Welcome onCreate={() => setTimeout(() => document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus(), 0)} disabled={busy} /> : <div className="thread">
            {messages.filter((message) => message.role !== "system").map((message) => <MessageBubble key={message.id} message={message} />)}
            {activeRun && <div className="message-row assistant-row"><div className="assistant-avatar">k</div><div className="message-content"><div className="message-author">Kara <span className="streaming-label"><i />{activeRun.status === "waiting" ? "Stopping…" : "Thinking"}</span></div>{activeRun.activities.length > 0 && <div className="tool-activity">{activeRun.activities.slice(-5).map((activity, index) => <div key={`${activity.label}-${index}`}><span className="activity-dot" />{activity.label}</div>)}</div>}{activeRun.text ? <MessageBody text={activeRun.text} /> : <div className="thinking-dots"><i /><i /><i /></div>}</div></div>}
            <div ref={messageEnd} />
          </div>}
        </div>
        <div className="composer-wrap"><form className="composer" onSubmit={(event) => void sendMessage(event)}><textarea value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={onComposerKeyDown} placeholder={activeId ? "Message Kara…" : restReady ? "Start a conversation to begin" : restInitializing ? "Connecting to Kara…" : "Kara is unavailable"} aria-label="Message Kara" disabled={!composerReady(restReady, connection, activeId)} rows={1} /><div className="composer-footer"><span><kbd>Enter</kbd> to send <span className="key-separator">·</span> <kbd>Shift + Enter</kbd> for a new line</span>{activeRun ? <button type="button" className="stop-button" onClick={cancelActive}><span>■</span> Stop</button> : <button type="submit" className="send-button" disabled={!draft.trim() || !composerReady(restReady, connection, activeId)} aria-label="Send message"><Glyph name="send" /></button>}</div></form><div className="composer-note">{restReady ? "Kara can make mistakes. Tool outputs are treated as untrusted information." : restInitializing ? "Loading backend state…" : "Kara is unavailable until REST initialization succeeds."}</div></div>
      </>}
      {section === "vision" && <section className="settings-content vision-page"><div className="memory-heading"><div><div className="section-kicker">EXPLICIT SCREEN INPUT</div><h1>Observe your screen</h1><p className="section-intro">{captureStatus?.enabled ? "Choose a display and capture one frame only after you press Capture." : "Native capture is disabled. Kara can fall back to the browser system display picker."}</p></div></div><article className="settings-card vision-card"><h2>{activeConversation?.title ?? "No conversation selected"}</h2><p>Capture is user initiated and the screenshot remains transient. It is removed when you switch conversations or submit it.</p>{captureStatus?.enabled && displays.length > 0 && <label className="vision-display"><span>Display</span><select value={selectedDisplayId} onChange={(event) => setSelectedDisplayId(event.target.value)}>{displays.map((display) => <option key={display.id} value={display.id}>{display.name}{display.primary ? " (primary)" : ""} - {display.bounds.width}x{display.bounds.height}</option>)}</select></label>}<div className="vision-actions"><button className="memory-create" type="button" disabled={!activeId || captureBusy} onClick={() => void captureScreen()}>{captureBusy ? "Capturing…" : "Capture display"}</button>{captureStatus?.enabled && <button className="secondary-button" type="button" disabled={captureBusy} onClick={() => void refreshScreenDisplays()}>Refresh displays</button>}<button className="secondary-button" type="button" disabled={!captureBusy} onClick={() => captureController.current?.abort()}>Cancel capture</button></div>{captureError && <p className="vision-status error-status" role="alert">{captureError}</p>}<p className="vision-status">{captureBusy ? "Processing one screenshot…" : captureStatus?.enabled ? "Native capture authorization is enabled." : "Waiting for explicit capture."}</p>{visual && visual.conversationId === activeId && <><div className="vision-preview"><img src={visual.previewUrl} alt="Captured screen preview" /><div><strong>Screenshot preview</strong><span>Sent only with the message below.</span><button className="secondary-button" type="button" onClick={() => { URL.revokeObjectURL(visual.previewUrl); setVisual(undefined); }}>Discard screenshot</button></div></div><form className="composer vision-composer" onSubmit={(event) => void sendMessage(event)}><textarea value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="What would you like Kara to look at?" aria-label="Question about screenshot" rows={3} /><button className="memory-create" type="submit" disabled={connection !== "connected" || !!activeRun || captureBusy}>Send visual context</button></form></>}</article></section>}
      {section === "voice" && <section className="settings-content voice-page"><div className="memory-heading"><div><div className="section-kicker">PUSH TO TALK</div><h1>Voice conversation</h1><p className="section-intro">Capture starts only after you press Start recording. Audio remains transient unless a configured provider receives it.</p></div></div><article className="settings-card voice-card"><h2>{activeConversation?.title ?? "No conversation selected"}</h2><div className={voiceRecording ? "voice-recording active" : "voice-recording"} role="status" aria-live="polite"><i />{voiceRecording ? "Recording in progress" : voiceSpeaking ? "Kara is speaking" : "Microphone idle"}</div><label className="voice-setting"><span>Microphone</span><select value={microphoneId ?? ""} onChange={(event) => setMicrophoneId(event.target.value || undefined)}><option value="">Default microphone</option>{microphones.map((device) => <option key={device.deviceId} value={device.deviceId}>{device.label || "Microphone"}</option>)}</select></label><VoiceSettingsPanel settings={voiceSettings} onChange={updateVoiceSettings} tts={voiceTts} status={voiceSettings.provider === "browser" ? "Browser SpeechSynthesis is active." : voiceEngineStatus?.kokoro.ready ? `Kokoro ready (${voiceEngineStatus.kokoro.voices.length} voices, CPU)` : voiceEngineStatus?.kokoro.error ? `Kokoro unavailable — browser fallback. ${voiceEngineStatus.kokoro.error}` : "Kokoro is starting…"} onPreview={() => setVoiceNotice("Previewing selected voice.")} /><div className="voice-actions"><button className="memory-create" type="button" disabled={!activeId || voiceRecording || voiceBusy} onClick={() => void startVoiceCapture()}>{voiceBusy && !voiceRecording ? "Starting…" : "Start recording"}</button><button className="memory-create" type="button" disabled={!voiceRecording || voiceBusy} onClick={() => void finishVoiceCapture()}>Stop & transcribe</button><button className="secondary-button" type="button" disabled={!voiceRecording} onClick={cancelVoiceCapture}>Cancel recording</button><button className="secondary-button" type="button" disabled={!voiceSpeaking} onClick={stopSpeaking}>Stop speaking</button></div>{voiceError && <p className="voice-status error-status" role="alert">{voiceError}</p>}<p className="voice-status" role="status">{voiceNotice ?? (voiceStatus?.sttProviderId ? "Configured backend STT is available." : "Browser speech recognition and synthesis are provider fallbacks.")}</p>{transcriptionPreview && <div className="transcription-preview"><strong>Recognized text</strong><p>{transcriptionPreview}</p></div>}</article></section>}
      {section === "workflows" && <section className="settings-content"><div className="memory-heading"><div><div className="section-kicker">CONTROLLED AUTOMATION</div><h1>Workflows</h1><p className="section-intro">Create bounded multi-step routines that use existing tools and approvals.</p></div><button className="memory-create" type="button" onClick={() => void createSimpleWorkflow()}>Create workflow</button></div>{workflowProposals.filter((proposal) => proposal.status === "pending" && proposal.kind === "create_workflow").length > 0 && <div className="workflow-proposals"><h2>Pending proposals</h2>{workflowProposals.filter((proposal) => proposal.status === "pending" && proposal.kind === "create_workflow").map((proposal) => <article className="settings-card proposal-card" key={proposal.id}><span className="card-eyebrow">AWAITING EXPLICIT CONFIRMATION</span><p>{proposal.explanation}</p><pre>{JSON.stringify(proposal.payload, null, 2)}</pre><div className="workflow-actions"><button className="memory-create" type="button" disabled={workflowBusy[proposal.id]} onClick={() => void confirmProposal(proposal.id)}>Confirm</button><button className="secondary-button" type="button" disabled={workflowBusy[proposal.id]} onClick={() => void rejectProposal(proposal.id)}>Reject</button></div></article>)}</div>}{interruptedWorkflows.length > 0 && <div className="workflow-proposals"><h2>Interrupted recovery</h2>{interruptedWorkflows.map((item) => <article className="settings-card recovery-card" key={item.workflow.id}><span className="card-eyebrow">REVIEW REQUIRED</span><h2>{item.workflow.name}</h2>{item.steps.map((step) => <p key={step.id}><strong>{step.toolName}</strong>: {step.status} · {step.retryability}{step.approvalRef ? ` · approval ${step.approvalRef}` : ""}</p>)}<div className="workflow-actions"><button className="secondary-button" type="button" onClick={() => void acknowledgeInterrupted(item.workflow.id)}>Acknowledge</button><button className="memory-create" type="button" disabled={workflowBusy[item.workflow.id]} onClick={() => void rerunInterrupted(item.workflow.id)}>Rerun only if safe</button></div></article>)}</div>}{notifications.filter((item) => item.type.startsWith("workflow")).length > 0 && <div className="workflow-notices">{notifications.filter((item) => item.type.startsWith("workflow")).slice(0, 5).map((item) => <div key={item.id}><strong>{item.title}</strong><span>{item.message}</span></div>)}</div>}<div className="workflow-list">{workflows.map((workflow) => <article className="settings-card workflow-card" key={workflow.id}><div className="card-heading"><div><span className="card-eyebrow">{workflow.status.toUpperCase()}</span><h2>{workflow.name}</h2></div><span className={workflow.enabled ? "availability good" : "availability"}><i />{workflow.enabled ? "enabled" : "disabled"}</span></div><p className="card-description">{workflow.definition.description ?? `${workflow.definition.steps.length} bounded step${workflow.definition.steps.length === 1 ? "" : "s"} · ${workflow.timezone}`}</p>{workflow.nextRunAt && <p className="workflow-schedule">Next run: {new Date(workflow.nextRunAt).toLocaleString()} · {workflow.timezone}</p>}<div className="workflow-actions"><button className="memory-create" type="button" disabled={!workflow.enabled || workflowBusy[workflow.id]} onClick={() => void runWorkflow(workflow.id)}>Run now</button><button className="secondary-button" type="button" disabled={workflowBusy[workflow.id]} onClick={() => void cancelWorkflow(workflow.id)}>Cancel</button></div></article>)}</div>{workflows.length === 0 && <div className="inline-empty">No workflows created yet.</div>}</section>}
      {section === "reminders" && <section className="settings-content"><div className="memory-heading"><div><div className="section-kicker">TIME-BASED TASKS</div><h1>Reminders</h1><p className="section-intro">Upcoming and completed reminders use the timezone shown when they are created.</p></div><button className="memory-create" type="button" onClick={() => void createSimpleReminder()}>Create reminder</button></div>{workflowProposals.filter((proposal) => proposal.status === "pending" && proposal.kind === "create_reminder").length > 0 && <div className="workflow-proposals"><h2>Pending reminder proposals</h2>{workflowProposals.filter((proposal) => proposal.status === "pending" && proposal.kind === "create_reminder").map((proposal) => <article className="settings-card proposal-card" key={proposal.id}><span className="card-eyebrow">AWAITING EXPLICIT CONFIRMATION</span><p>{proposal.explanation}</p><pre>{JSON.stringify(proposal.payload, null, 2)}</pre><div className="workflow-actions"><button className="memory-create" type="button" disabled={workflowBusy[proposal.id]} onClick={() => void confirmProposal(proposal.id)}>Confirm</button><button className="secondary-button" type="button" disabled={workflowBusy[proposal.id]} onClick={() => void rejectProposal(proposal.id)}>Reject</button></div></article>)}</div>}{notifications.filter((item) => item.type === "reminder_due").length > 0 && <div className="workflow-notices">{notifications.filter((item) => item.type === "reminder_due").slice(0, 5).map((item) => <div key={item.id}><strong>{item.title}</strong><span>{item.message}</span></div>)}</div>}<div className="reminder-list">{reminders.map((reminder) => <article className="settings-card reminder-card" key={reminder.id}><div><span className="card-eyebrow">      {reminder.state.toUpperCase()}</span><h2>{reminder.title}</h2><p>{reminder.nextRunAt ? new Date(reminder.nextRunAt).toLocaleString() : new Date(reminder.dueAt).toLocaleString()} · {reminder.timezone}</p></div><div className="workflow-actions">{reminder.state === "active" && <button className="memory-create" type="button" disabled={reminderBusy[reminder.id]} onClick={() => void completeReminder(reminder.id)}>Complete</button>}<button className="secondary-button" type="button" disabled={reminderBusy[reminder.id]} onClick={() => void deleteReminder(reminder.id)}>Delete</button></div></article>)}</div>{reminders.length === 0 && <div className="inline-empty">No reminders created yet.</div>}</section>}
      {section === "approvals" && <ApprovalsView approvals={approvals} tools={tools} busy={approvalBusy} onDecide={(id, action) => void decide(id, action)} />}
      {section === "memories" && <MemoryView memories={memories} query={memoryQuery} state={memoryState} loading={memoryLoading} error={memoryError} hasMore={memoryHasMore} detailId={memoryDetailId} deletingId={memoryDeletingId} onQueryChange={setMemoryQuery} onSearch={submitMemorySearch} onStateChange={(state) => { setMemoryState(state); setMemoryOffset(0); }} onCreate={() => setMemoryEditor("new")} onEdit={setMemoryEditor} onDelete={(memory) => void deleteMemory(memory)} onToggleDetail={(id) => setMemoryDetailId((current) => current === id ? undefined : id)} onLoadMore={() => void loadMemoryPage(false)} onRetry={() => void loadMemoryPage(true)} />}
      {section === "settings" && <SettingsView models={models} activeModelId={activeModelId} onSelectModel={(modelId) => void selectModel(modelId)} persona={persona} backend={backend} tools={tools} connection={connection} />}
    </main>
    {memoryEditor && <MemoryEditor memory={memoryEditor === "new" ? undefined : memoryEditor} saving={memorySaving} error={memoryError} onClose={() => { if (!memorySaving) { setMemoryEditor(undefined); setMemoryError(undefined); } }} onSubmit={(event) => void saveMemory(event)} />}
  </div>;
}

export function confirmMemoryDeletion(memory: Pick<Memory, "content">, confirmDialog: (message: string) => boolean): boolean {
  return confirmDialog(`Delete this memory?\n\n${memory.content.slice(0, 180)}`);
}
function Welcome({ onCreate, disabled }: { onCreate: () => void; disabled: boolean }) { return <div className="welcome"><div className="welcome-symbol"><span>k</span><i /></div><div className="eyebrow">YOUR PERSONAL ASSISTANT</div><h1>A little more room<br />to <em>think clearly.</em></h1><p>Ask a question, work through an idea, or simply start wherever you are.</p><button className="welcome-cta" disabled={disabled} onClick={onCreate}>Start a conversation <span>↗</span></button><div className="welcome-footnote">Private by design · Powered by your configured models</div></div>; }
function MessageBubble({ message }: { message: Message }) {
  if (message.role === "tool") return <div className="tool-message"><span className="tool-message-icon">↳</span><div><small>TOOL RESULT · {message.name ?? "tool"}</small><MessageBody text={message.content} /></div></div>;
  const user = message.role === "user";
  return <div className={user ? "message-row user-row" : "message-row assistant-row"}>{!user && <div className="assistant-avatar">k</div>}<div className="message-content"><div className="message-author">{user ? "You" : "Kara"}<time>{formatTime(message.timestamp)}</time></div><MessageBody text={message.content} /></div></div>;
}
function MessageBody({ text }: { text: string }) {
  const parts = text.split(/```([^\n]*)\n([\s\S]*?)```/g);
  return <div className="markdown-body">{parts.map((part, index) => index % 3 === 0 ? part.split(/\n{2,}/).filter(Boolean).map((paragraph, paragraphIndex) => <p key={`${index}-${paragraphIndex}`}>{paragraph.split("\n").map((line, lineIndex) => <span key={lineIndex}>{lineIndex > 0 && <br />}{line}</span>)}</p>) : index % 3 === 1 ? null : <pre key={index}><code>{part}</code></pre>)}</div>;
}
export function MemoryView({ memories, query, state, loading, error, hasMore, detailId, deletingId, onQueryChange, onSearch, onStateChange, onCreate, onEdit, onDelete, onToggleDetail, onLoadMore, onRetry }: {
  memories: readonly Memory[]; query: string; state: Memory["state"]; loading: boolean; error: string | undefined; hasMore: boolean; detailId: string | undefined; deletingId: string | undefined;
  onQueryChange: (value: string) => void; onSearch: (event: FormEvent) => void; onStateChange: (state: Memory["state"]) => void; onCreate: () => void;
  onEdit: (memory: Memory) => void; onDelete: (memory: Memory) => void; onToggleDetail: (id: string) => void; onLoadMore: () => void; onRetry: () => void;
}) {
  return <section className="settings-content memory-page">
    <div className="memory-heading"><div><div className="section-kicker">YOUR CURATED KNOWLEDGE</div><h1>Memory library</h1><p className="section-intro">Memories are saved only when you add them. Review, refine, or remove them any time.</p></div><button className="memory-create" onClick={onCreate}><span>＋</span> Add memory</button></div>
    <div className="memory-toolbar"><form className="memory-search" onSubmit={onSearch}><Glyph name="search" /><input aria-label="Search memories" placeholder="Search your memories…" value={query} onChange={(event) => onQueryChange(event.target.value)} /><button type="submit" disabled={loading}>Search</button></form><label className="memory-filter"><span>SHOWING</span><select aria-label="Memory status" value={state} onChange={(event) => onStateChange(event.target.value as Memory["state"])}><option value="active">Active</option><option value="archived">Archived</option></select></label></div>
    <div className="memory-summary"><span>{loading ? "Loading memories…" : `${memories.length}${hasMore ? "+" : ""} ${state} memories${query.trim() ? ` matching “${query.trim()}”` : ""}`}</span><span>Keyword search · SQLite FTS5</span></div>
    {error && <div className="memory-error" role="alert"><span>{error}</span><button onClick={onRetry}>Try again</button></div>}
    {!error && !loading && memories.length === 0 && <div className="empty-card memory-empty"><div className="empty-shield"><Glyph name="memory" /></div><h2>{query.trim() ? "No memories found" : state === "active" ? "A fresh start" : "No archived memories"}</h2><p>{query.trim() ? "Try a different phrase or check your spelling." : state === "active" ? "Save a detail you want Kara to remember. Nothing is added automatically." : "Archived memories will appear here."}</p>{!query.trim() && state === "active" && <button className="memory-create" onClick={onCreate}><span>＋</span> Add your first memory</button>}</div>}
    <div className="memory-list">{memories.map((memory) => <article className={detailId === memory.id ? "memory-card expanded" : "memory-card"} key={memory.id}>
      <div className="memory-card-main"><div className="memory-category-mark"><Glyph name="memory" /></div><div className="memory-card-copy"><div className="memory-meta-line"><span className="memory-category">{memory.category}</span><span className="memory-separator">·</span><time>{formatDate(memory.updatedAt)}</time>{memory.state === "archived" && <span className="archived-chip">Archived</span>}</div><h2>{memoryTitle(memory.content)}</h2><p>{memory.content}</p>{memory.tags.length > 0 && <div className="memory-tags">{memory.tags.map((tag) => <span key={tag}>#{tag}</span>)}</div>}</div><button className="memory-expand" aria-expanded={detailId === memory.id} aria-label={`${detailId === memory.id ? "Hide" : "View"} details for ${memoryTitle(memory.content)}`} onClick={() => onToggleDetail(memory.id)}>{detailId === memory.id ? "−" : "⌄"}</button></div>
      {detailId === memory.id && <div className="memory-details"><div className="memory-detail-grid"><div><span>CREATED</span><strong>{formatDateTime(memory.createdAt)}</strong></div><div><span>LAST UPDATED</span><strong>{formatDateTime(memory.updatedAt)}</strong></div><div><span>IMPORTANCE</span><strong>{Math.round(memory.importance * 100)}%</strong></div><div><span>CONFIDENCE</span><strong>{Math.round(memory.confidence * 100)}%</strong></div></div>{memory.sourceConversationId && <div className="memory-origin"><span>SOURCE CONVERSATION</span><code>{memory.sourceConversationId}</code></div>}{memory.sourceMessageId && <div className="memory-origin"><span>SOURCE MESSAGE</span><code>{memory.sourceMessageId}</code></div>}{memory.metadata && Object.keys(memory.metadata).length > 0 && <div className="memory-metadata"><span>ADDITIONAL METADATA</span>{Object.entries(memory.metadata).map(([key, value]) => <div key={key}><code>{key}</code><span>{String(value)}</span></div>)}</div>}<div className="memory-actions"><span>Stored as an explicit memory</span><div><button className="deny-button" disabled={deletingId === memory.id} onClick={() => onDelete(memory)}>{deletingId === memory.id ? "Deleting…" : "Delete"}</button><button className="grant-button" onClick={() => onEdit(memory)}>Edit memory</button></div></div></div>}
    </article>)}</div>
    {hasMore && <div className="memory-more"><button onClick={onLoadMore} disabled={loading}>{loading ? "Loading…" : "Load more memories"}</button></div>}
  </section>;
}
export function MemoryEditor({ memory, saving, error, onClose, onSubmit }: { memory: Memory | undefined; saving: boolean; error: string | undefined; onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const [importance, setImportance] = useState(memory?.importance ?? .7);
  const [confidence, setConfidence] = useState(memory?.confidence ?? .8);
  return <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="memory-dialog" role="dialog" aria-modal="true" aria-labelledby="memory-dialog-title"><div className="dialog-top"><div><div className="section-kicker">{memory ? "REFINE A MEMORY" : "SAVE FOR LATER"}</div><h2 id="memory-dialog-title">{memory ? "Edit memory" : "Add a memory"}</h2></div><button className="dialog-close" onClick={onClose} disabled={saving} aria-label="Close memory form">×</button></div><p className="dialog-intro">This memory will be stored in Kara’s local library. It will never be created from a conversation without your action.</p><form className="memory-form" onSubmit={onSubmit}>
    <label>Category<select name="category" defaultValue={memory?.category ?? "semantic"}><option value="episodic">Episodic</option><option value="semantic">Semantic</option><option value="preference">Preference</option><option value="procedural">Procedural</option></select></label>
    <label>Memory<textarea name="content" required minLength={1} maxLength={100_000} rows={5} defaultValue={memory?.content ?? ""} placeholder="What would you like Kara to remember?" /></label>
    <label>Tags <span className="form-hint">Separate with commas</span><input name="tags" maxLength={2_000} defaultValue={memory?.tags.join(", ") ?? ""} placeholder="work, writing, preferences" /></label>
    <div className="memory-score-fields"><label>Importance <span>{Math.round(importance * 100)}%</span><input type="range" name="importance" min="0" max="1" step="0.05" value={importance} onChange={(event) => setImportance(Number(event.target.value))} /></label><label>Confidence <span>{Math.round(confidence * 100)}%</span><input type="range" name="confidence" min="0" max="1" step="0.05" value={confidence} onChange={(event) => setConfidence(Number(event.target.value))} /></label></div>
    {error && <div className="memory-error inline" role="alert">{error}</div>}<div className="dialog-actions"><button type="button" className="deny-button" onClick={onClose} disabled={saving}>Cancel</button><button type="submit" className="grant-button" disabled={saving}>{saving ? "Saving…" : memory ? "Save changes" : "Save memory"}</button></div>
  </form></section></div>;
}
function ApprovalsView({ approvals, tools, busy, onDecide }: { approvals: readonly Approval[]; tools: readonly Tool[]; busy: Readonly<Record<string, boolean>>; onDecide: (id: string, action: "approve" | "deny") => void }) {
  return <section className="settings-content approval-page"><div className="section-kicker">REVIEW REQUIRED</div><h1>Tool approvals</h1><p className="section-intro">Kara will wait for your decision before using tools that need permission.</p>
    {approvals.length === 0 ? <div className="empty-card"><div className="empty-shield"><Glyph name="shield" /></div><h2>Nothing needs your attention</h2><p>Approval requests will appear here while a response is waiting.</p></div> : <div className="approval-list">{approvals.map((approval) => { const tool = tools.find((item) => item.id === approval.toolId); const disabled = !!busy[approval.toolCallId]; return <article className="approval-card" key={approval.toolCallId}><div className="approval-card-top"><div className="tool-icon"><Glyph name="spark" /></div><div className="approval-title"><h2>{tool?.name ?? approval.toolId}</h2><p>{tool?.description ?? "A registered Kara tool requested permission."}</p></div><span className="pending-pill">Pending</span></div><div className="approval-details"><div><span>TOOL CALL</span><code>{approval.toolCallId}</code></div><div><span>EXPIRES</span><strong>{formatExpiry(approval.expiresAt)}</strong></div></div>{approval.permissions.length > 0 && <div className="permission-list"><span>REQUESTED PERMISSIONS</span><div>{approval.permissions.map((permission) => <code key={permission}>{permission}</code>)}</div></div>}<div className="approval-actions"><span>Approval applies to this call only.</span><div><button className="deny-button" disabled={disabled} onClick={() => onDecide(approval.toolCallId, "deny")}>{disabled ? "Working…" : "Deny"}</button><button className="grant-button" disabled={disabled} onClick={() => onDecide(approval.toolCallId, "approve")}>{disabled ? "Working…" : "Allow once"}</button></div></div></article>; })}</div>}
  </section>;
}
function SettingsView({ models, activeModelId, onSelectModel, persona, backend, tools, connection }: { models: readonly Model[]; activeModelId: string | undefined; onSelectModel: (modelId: string) => void; persona: Persona | undefined; backend: { status: string; dependencies: { database: string; providersConfigured: number } } | undefined; tools: readonly Tool[]; connection: StreamConnectionState }) {
  return <section className="settings-content"><div className="section-kicker">PREFERENCES & STATUS</div><h1>Settings</h1><p className="section-intro">A clear view of the models and services Kara can currently reach.</p>
    <div className="settings-grid"><article className="settings-card model-card"><div className="card-heading"><div><span className="card-eyebrow">INFERENCE</span><h2>Available models</h2></div><span className="count-chip">{models.length}</span></div><p className="card-description">Select an available, admitted model. Vision requests still require verified vision and explicit image support.</p>{models.length ? <div className="model-list">{models.map((model) => <div className="model-row" key={model.id}><div className="model-mark">{model.displayName.slice(0, 1).toUpperCase()}</div><div className="model-info"><strong>{model.displayName}</strong><span>{model.providerId} · {model.modelType}</span></div><button className={activeModelId === model.id ? "secondary-button active-model" : "secondary-button"} type="button" disabled={model.availability !== "available"} onClick={() => onSelectModel(model.id)}>{activeModelId === model.id ? "Active" : "Select"}</button><span className={model.availability === "available" ? "availability good" : "availability"}><i />{model.availability}</span><div className="capability-list">{model.verifiedCapabilities.map((capability) => <span key={capability}>{capability.replaceAll("_", " ")}</span>)}</div></div>)}</div> : <div className="inline-empty">No models are registered yet.</div>}</article>
      <article className="settings-card persona-card"><div className="card-heading"><div><span className="card-eyebrow">IDENTITY</span><h2>About Kara</h2></div><span className="revision-chip">REV {persona?.revision ?? "—"}</span></div>{persona ? <><div className="persona-name"><div className="persona-avatar">k</div><div><strong>{persona.configuration.name}</strong><span>{persona.configuration.identity}</span></div></div><div className="persona-facts"><div><span>COMMUNICATION</span><strong>{persona.configuration.communicationStyle}</strong></div><div><span>TONE</span><strong>{persona.configuration.tone}</strong></div></div><div className="trait-list">{persona.configuration.coreTraits.map((trait) => <span key={trait}>{trait}</span>)}</div><p className="persona-note">Persona changes are managed by the backend. This screen is read-only.</p></> : <div className="inline-empty">Persona information is unavailable.</div>}</article>
      <article className="settings-card status-card"><div className="card-heading"><div><span className="card-eyebrow">LOCAL SERVICES</span><h2>Connection</h2></div><ConnectionDot state={connection} /></div><div className="service-row"><span>Backend API</span><strong className={backend?.status === "healthy" ? "status-good" : ""}>{backend?.status ?? connectionLabel(connection)}</strong></div><div className="service-row"><span>Database</span><strong className={backend?.dependencies.database === "ready" ? "status-good" : ""}>{backend?.dependencies.database ?? "Checking…"}</strong></div><div className="service-row"><span>Configured providers</span><strong>{backend?.dependencies.providersConfigured ?? "—"}</strong></div><div className="service-row"><span>Registered tools</span><strong>{tools.length}</strong></div><div className="service-url"><span>LOCAL ENDPOINT</span><code>{api.baseUrl}</code></div></article></div>
  </section>;
}
function Glyph({ name }: { name: "chat" | "shield" | "settings" | "send" | "spark" | "memory" | "search" | "vision" }) {
  const paths = { vision: <><rect x="3" y="4" width="18" height="15" rx="2" /><circle cx="12" cy="11.5" r="3" /><path d="M8 22h8M12 19v3" /></>, chat: <><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l-2 2v-5a7.5 7.5 0 1 1 17-4.5Z" /><path d="M7.5 10h7M7.5 13.5h4" /></>, shield: <><path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" /><path d="m9 12 2 2 4-4" /></>, settings: <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8 8 0 0 1-1.8 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.8-1l-1.7.6-1.4-2.4 1.4-1.1a8 8 0 0 1 0-2l-1.4-1.1 1.4-2.4 1.7.6a8 8 0 0 1 1.8-1l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.8 1l1.7-.6 1.4 2.4-1.4 1.1a8 8 0 0 1 0 2Z" transform="translate(-1 -1) scale(.98)" /></>, send: <><path d="m22 2-7 20-4-9-9-4Z" /><path d="M22 2 11 13" /></>, spark: <><path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3Z" /><path d="m19 14 1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1 1-2.5Z" /></>, memory: <><path d="M12 3a3 3 0 0 0-5.7 1.3A3.5 3.5 0 0 0 4 10a3.5 3.5 0 0 0 1.8 6.1A3.2 3.2 0 0 0 12 18.5Z" /><path d="M12 3a3 3 0 0 1 5.7 1.3A3.5 3.5 0 0 1 20 10a3.5 3.5 0 0 1-1.8 6.1 3.2 3.2 0 0 1-6.2 2.4ZM8 8h.01M16 8h.01M7.5 12h.01M16.5 12h.01M9 16h.01M15 16h.01" /></>, search: <><circle cx="10.8" cy="10.8" r="6.3" /><path d="m16 16 4.5 4.5" /></> };
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}
function ConnectionDot({ state }: { state: StreamConnectionState }) { return <span className={`connection-dot ${state}`} aria-hidden="true" />; }
function connectionLabel(state: StreamConnectionState, restReady = false, restInitializing = false): string {
  if (state === "connected" && restReady) return "Backend connected";
  if (state === "connected" && restInitializing) return "WebSocket connected · initializing REST";
  if (state === "connected") return "WebSocket connected · REST unavailable";
  if (state === "connecting") return "Connecting…";
  if (state === "error") return "Connection interrupted";
  return "Backend disconnected";
}
function formatTime(value: string): string { const date = new Date(value); return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date); }
function formatDate(value: string): string { const date = new Date(value); return Number.isNaN(date.getTime()) ? "Unknown date" : new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(date); }
function formatDateTime(value: string): string { const date = new Date(value); return Number.isNaN(date.getTime()) ? "Unknown" : new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(date); }
function memoryTitle(content: string): string { const firstLine = content.split(/\r?\n/u, 1)[0]?.trim() ?? "Saved memory"; return firstLine.length > 72 ? `${firstLine.slice(0, 69)}…` : firstLine || "Saved memory"; }
function formatExpiry(value: string): string { const date = new Date(value); return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); }
function errorMessage(error: unknown): string { return error instanceof Error ? error.message : "Something went wrong. Please try again."; }

import { randomUUID } from "node:crypto";
import type { KaraDatabase } from "../database/database.js";
import type { AuthoringProposal, AuthoringProposalKind, AuthoringProposalStatus } from "./authoring-types.js";

export class AuthoringProposalStore {
  constructor(private readonly database: KaraDatabase) {}

  create(input: { readonly kind: AuthoringProposalKind; readonly payload: Readonly<Record<string, unknown>>; readonly explanation: string; readonly conversationId?: string; readonly ttlMs?: number }, now = new Date()): AuthoringProposal {
    const proposal: AuthoringProposal = {
      id: randomUUID(),
      ...(input.conversationId === undefined ? {} : { conversationId: input.conversationId }),
      kind: input.kind,
      status: "pending",
      payload: input.payload,
      explanation: input.explanation,
      expiresAt: new Date(now.getTime() + (input.ttlMs ?? 10 * 60 * 1000)),
      createdAt: now,
      updatedAt: now,
    };
    this.database.client.prepare("INSERT INTO workflow_authoring_proposals(id,conversation_id,kind,status,payload,explanation,expires_at,created_at,updated_at,confirmed_at,artifact_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
      .run(proposal.id, proposal.conversationId ?? null, proposal.kind, proposal.status, JSON.stringify(proposal.payload), proposal.explanation, proposal.expiresAt.getTime(), proposal.createdAt.getTime(), proposal.updatedAt.getTime(), null, null);
    return proposal;
  }

  get(id: string, now = new Date()): AuthoringProposal | undefined {
    const row = this.database.client.prepare("SELECT * FROM workflow_authoring_proposals WHERE id=?").get(id) as ProposalRow | undefined;
    if (!row) return undefined;
    if (row.status === "pending" && row.expires_at <= now.getTime()) {
      this.database.client.prepare("UPDATE workflow_authoring_proposals SET status='expired',updated_at=? WHERE id=?").run(now.getTime(), id);
      row.status = "expired";
    }
    return rowProposal(row);
  }

  list(status?: AuthoringProposalStatus): readonly AuthoringProposal[] {
    const rows = status
      ? this.database.client.prepare("SELECT * FROM workflow_authoring_proposals WHERE status=? ORDER BY created_at DESC").all(status) as ProposalRow[]
      : this.database.client.prepare("SELECT * FROM workflow_authoring_proposals ORDER BY created_at DESC").all() as ProposalRow[];
    return rows.map(rowProposal);
  }

  confirm(id: string, artifactId: string, now = new Date()): AuthoringProposal | undefined {
    const proposal = this.get(id, now);
    if (!proposal || proposal.status !== "pending") return undefined;
    const updated = this.database.client.prepare("UPDATE workflow_authoring_proposals SET status='confirmed',confirmed_at=?,artifact_id=?,updated_at=? WHERE id=? AND status='pending'").run(now.getTime(), artifactId, now.getTime(), id);
    if (updated.changes !== 1) return undefined;
    return this.get(id, now);
  }

  reject(id: string, now = new Date()): AuthoringProposal | undefined {
    const proposal = this.get(id, now);
    if (!proposal || proposal.status !== "pending") return undefined;
    this.database.client.prepare("UPDATE workflow_authoring_proposals SET status='rejected',updated_at=? WHERE id=? AND status='pending'").run(now.getTime(), id);
    return this.get(id, now);
  }
}

interface ProposalRow { id: string; conversation_id: string | null; kind: AuthoringProposalKind; status: AuthoringProposalStatus; payload: string; explanation: string; expires_at: number; created_at: number; updated_at: number; confirmed_at: number | null; artifact_id: string | null }
function rowProposal(row: ProposalRow): AuthoringProposal {
  return { id: row.id, ...(row.conversation_id === null ? {} : { conversationId: row.conversation_id }), kind: row.kind, status: row.status, payload: JSON.parse(row.payload) as Readonly<Record<string, unknown>>, explanation: row.explanation, expiresAt: new Date(row.expires_at), createdAt: new Date(row.created_at), updatedAt: new Date(row.updated_at), ...(row.confirmed_at === null ? {} : { confirmedAt: new Date(row.confirmed_at) }), ...(row.artifact_id === null ? {} : { artifactId: row.artifact_id }) };
}

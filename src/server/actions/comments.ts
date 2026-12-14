"use server";

import { headers } from "next/headers";
import { auth } from "~/server/better-auth";
import { db } from "~/server/db";
import { isAdmin } from "~/server/better-auth/roles";
import { z } from "zod";
import { zDateIso, zId, zShortText } from "~/server/validation";
import { MAX_MINUTES, type Span } from "~/lib/daySegments";

export type EmployeeDayCommentDto = {
  id: string;
  text: string;
  authorId: string;
  authorName: string;
  createdAtIso: string;
  canDelete: boolean;
  /** null = whole day, otherwise the span (minutes from workday start) the note is about. */
  span: Span | null;
};

const zMinute = z.number().int().min(0).max(MAX_MINUTES);
const zNoteSpan = z
  .object({ startMin: zMinute, endMin: zMinute })
  .refine((s) => s.endMin > s.startMin, { message: "Empty span" })
  .nullable();

const spanOf = (c: { startMin: number | null; endMin: number | null }): Span | null =>
  c.startMin === null || c.endMin === null ? null : { startMin: c.startMin, endMin: c.endMin };

const getRequiredSession = async () => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id) throw new Error("Not authenticated");
  return session;
};

export async function listComments(employeeId: string, dateIso: string): Promise<EmployeeDayCommentDto[]> {
  const session = await getRequiredSession();
  employeeId = zId.parse(employeeId);
  const date = new Date(zDateIso.parse(dateIso));

  const comments = await db.employeeDayComment.findMany({
    where: { employeeId, date },
    include: { author: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  });

  return comments.map((c) => ({
    id: c.id,
    text: c.text,
    authorId: c.authorId,
    authorName: c.author.name,
    createdAtIso: c.createdAt.toISOString(),
    canDelete: isAdmin(session.user.role) || c.authorId === session.user.id,
    span: spanOf(c),
  }));
}

export async function addComment(
  employeeId: string,
  dateIso: string,
  text: string,
  span: Span | null = null,
): Promise<EmployeeDayCommentDto> {
  const session = await getRequiredSession();
  employeeId = zId.parse(employeeId);
  const date = new Date(zDateIso.parse(dateIso));
  const trimmed = zShortText.parse(text);
  if (!trimmed) throw new Error("Comment text is required");
  span = zNoteSpan.parse(span);

  const created = await db.employeeDayComment.create({
    data: { employeeId, date, authorId: session.user.id, text: trimmed, startMin: span?.startMin ?? null, endMin: span?.endMin ?? null },
    include: { author: { select: { name: true } } },
  });

  return {
    id: created.id,
    text: created.text,
    authorId: created.authorId,
    authorName: created.author.name,
    createdAtIso: created.createdAt.toISOString(),
    canDelete: true,
    span: spanOf(created),
  };
}

export async function deleteComment(commentId: string): Promise<void> {
  const session = await getRequiredSession();
  commentId = zId.parse(commentId);

  const comment = await db.employeeDayComment.findUnique({ where: { id: commentId } });
  if (!comment) return;

  if (comment.authorId !== session.user.id && !isAdmin(session.user.role)) {
    throw new Error("Not allowed to delete this comment");
  }

  await db.employeeDayComment.delete({ where: { id: commentId } });
}

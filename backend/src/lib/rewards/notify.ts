import { prisma } from '../../db';

/** In-app message to a user (shows in their notifications). Best-effort: a failed notification never breaks the action behind it. */
export async function notify(sessionId: string, type: 'promotion' | 'points', text: string, db: any = prisma): Promise<void> {
  try {
    await db.notification.create({ data: { recipientSessionId: sessionId, type, actorSessionId: 'system', commentText: text.slice(0, 300) } });
  } catch (err) {
    console.error('notification failed', err);
  }
}

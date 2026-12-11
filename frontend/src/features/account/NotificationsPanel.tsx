import { timeAgo } from '../../lib/format';
import { errorMessage } from '../../lib/errors';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AppNotification } from '../../lib/types';
import { api } from '../../lib/api';
import { mediaUrl } from '../../lib/config';
import Avatar from '../../components/Avatar';
import { UserPlus, MessageCircle, Award, Megaphone, Bell } from 'lucide-react';
import { Sheet, EmptyState, StatusLine } from '../../components/ui';

interface Props {
  onClose: () => void;
  /** Called once the panel has marked everything read, so the caller
   *  (App.tsx) can zero out the bell badge immediately rather than
   *  waiting for the next poll. */
  onRead: () => void;
}

function NotificationRow({ n }: { n: AppNotification }) {
  if (n.type === 'promotion' || n.type === 'points') {
    // Piitrade's own message (promotion updates, points earned). Points and promotions are managed in the mobile app, so there is nowhere to link to.
    return (
      <div className={`flex items-center gap-3 px-4 py-3 ${!n.read ? 'bg-brand-orange/[0.07]' : ''}`}>
        <div className="w-10 h-10 rounded-full bg-hover flex items-center justify-center shrink-0 text-fg-muted">
          {n.type === 'points' ? <Award size={18} /> : <Megaphone size={18} />}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-fg text-sm">{n.commentText}</p>
          <p className="text-fg-faint text-xs mt-0.5">{timeAgo(n.createdAt)}</p>
        </div>
      </div>
    );
  }
  const actorName = n.actor.displayName || (n.actor.handle ? `@${n.actor.handle}` : 'Someone');
  const target = n.type === 'follow' ? (n.actor.handle ? `/u/${n.actor.handle}` : '/discover') : n.video ? `/v/${n.video.id}` : '/discover';

  return (
    <Link to={target} className={`flex items-center gap-3 px-4 py-3 hover:bg-white/5 ${!n.read ? 'bg-brand-orange/[0.07]' : ''}`}>
      <Avatar src={n.actor.avatar} size={40} alt={actorName} />
      <div className="flex-1 min-w-0">
        <p className="text-fg text-sm">
          <span className="font-semibold">{actorName}</span>{' '}
          {n.type === 'follow' ? (
            <span className="text-fg-muted">started following you</span>
          ) : (
            <span className="text-fg-muted">commented: "{n.commentText}"</span>
          )}
        </p>
        <p className="text-fg-faint text-xs mt-0.5">{timeAgo(n.createdAt)}</p>
      </div>
      <div className="shrink-0 text-fg-faint">{n.type === 'follow' ? <UserPlus size={16} /> : <MessageCircle size={16} />}</div>
      {n.video?.poster && (
        <img src={mediaUrl(n.video.poster)} alt="" className="w-10 h-12 rounded-md object-contain bg-stage shrink-0" />
      )}
    </Link>
  );
}

export default function NotificationsPanel({ onClose, onRead }: Props) {
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getNotifications()
      .then((res) => setNotifications(res.notifications))
      .catch((err) => setError(errorMessage(err, 'Could not load notifications')))
      .finally(() => setLoading(false));

    // Opening the panel is the "seen it" signal — matches how most
    // notification centers behave, and keeps the client from having
    // to track read state per item.
    api.markNotificationsRead().then(onRead).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Sheet title="Notifications" closeLabel="Close notifications" onClose={onClose} zClass="z-[70]">
      {loading && (
        <div className="space-y-3 p-4" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-12 rounded-card" />
          ))}
        </div>
      )}
      {!loading && error && <StatusLine tone="error">{error}</StatusLine>}
      {!loading && !error && notifications.length === 0 && (
        <EmptyState icon={<Bell size={24} />} title="You’re all caught up" hint="You’ll see new followers and comments on your videos here." />
      )}
      {!loading && !error && notifications.map((n) => <NotificationRow key={n.id} n={n} />)}
    </Sheet>
  );
}

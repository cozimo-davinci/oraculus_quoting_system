import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Crown, Loader2, LogOut, MessageSquarePlus, Search, ShieldAlert, Trash2, UserMinus, UserPlus, Users } from 'lucide-react';
import { toast } from 'sonner';
import API from '@/services/api';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { ChatDirectoryUser, ChatRoomDetail } from './types';

interface NewDmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  directory: ChatDirectoryUser[];
  isLoadingDirectory?: boolean;
  currentUserId: string;
  onRoomReady: (roomId: string) => void;
}

export function NewDmDialog({
  open,
  onOpenChange,
  directory,
  isLoadingDirectory = false,
  currentUserId,
  onRoomReady,
}: NewDmDialogProps) {
  const [search, setSearch] = useState('');
  const queryClient = useQueryClient();

  const handleOpenChange = (next: boolean) => {
    if (!next) setSearch('');
    onOpenChange(next);
  };

  const mutation = useMutation({
    mutationFn: async (targetUserId: string) => {
      const { data } = await API.post<{ roomId: string }>('/chat/dm', { targetUserId });
      return data.roomId;
    },
    onSuccess: (roomId) => {
      setSearch('');
      void queryClient.invalidateQueries({ queryKey: ['chat', 'rooms'] });
      onOpenChange(false);
      onRoomReady(roomId);
    },
    onError: (err: unknown) => {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Failed to start direct message');
    },
  });

  const teammates = directory.filter((u) => {
    if (u.id === currentUserId || !u.isActive) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      (u.fullName || '').toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q)
    );
  });

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md rounded-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <MessageSquarePlus className="h-4 w-4 text-primary" />
            New Direct Message
          </DialogTitle>
          <DialogDescription>Select a teammate to start or resume a 1-on-1 conversation.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search teammates..."
              className="w-full h-9 rounded-xl border border-border bg-background pl-9 pr-3 text-sm outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          <div className="max-h-72 overflow-y-auto space-y-1.5">
            {isLoadingDirectory ? (
              <div className="flex items-center justify-center py-8 text-xs text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                Loading teammates...
              </div>
            ) : teammates.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">No active teammates found.</div>
            ) : (
              teammates.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  disabled={mutation.isPending}
                  onClick={() => mutation.mutate(u.id)}
                  className="w-full flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-left transition-colors hover:bg-accent/50 cursor-pointer disabled:opacity-50"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-foreground truncate">
                      {u.fullName || u.email}
                    </div>
                    <div className="text-xs text-muted-foreground truncate">{u.email}</div>
                  </div>
                  <span className="shrink-0 rounded-md bg-muted px-2 py-0.5 text-[10px] font-bold uppercase text-muted-foreground">
                    {u.role}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface NewGroupDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  directory: ChatDirectoryUser[];
  isLoadingDirectory?: boolean;
  currentUserId: string;
  onRoomReady: (roomId: string) => void;
}

export function NewGroupDialog({
  open,
  onOpenChange,
  directory,
  isLoadingDirectory = false,
  currentUserId,
  onRoomReady,
}: NewGroupDialogProps) {
  const [name, setName] = useState('');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const queryClient = useQueryClient();

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setName('');
      setSearch('');
      setSelectedIds([]);
    }
    onOpenChange(next);
  };

  const mutation = useMutation({
    mutationFn: async () => {
      const { data } = await API.post<{ roomId: string }>('/chat/groups', {
        name: name.trim(),
        memberIds: selectedIds,
      });
      return data.roomId;
    },
    onSuccess: (roomId) => {
      toast.success('Group chat created');
      setName('');
      setSearch('');
      setSelectedIds([]);
      void queryClient.invalidateQueries({ queryKey: ['chat', 'rooms'] });
      onOpenChange(false);
      onRoomReady(roomId);
    },
    onError: (err: unknown) => {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Failed to create group');
    },
  });

  const teammates = directory.filter((u) => {
    if (u.id === currentUserId || !u.isActive) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      (u.fullName || '').toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q)
    );
  });
  const toggleMember = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md rounded-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Users className="h-4 w-4 text-primary" />
            Create Group Chat
          </DialogTitle>
          <DialogDescription>
            You will be the group creator and can add or remove members at any time.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Group Name
            </label>
            <input
              type="text"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., GTA Sliding Door Deals"
              className="mt-1 w-full h-9 rounded-xl border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Members ({selectedIds.length} selected)
            </label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter teammates..."
                className="w-full h-8 rounded-xl border border-border bg-background pl-8 pr-3 text-xs outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
            <div className="max-h-52 overflow-y-auto space-y-1.5">
              {isLoadingDirectory ? (
                <div className="flex items-center justify-center py-6 text-xs text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                  Loading teammates...
                </div>
              ) : teammates.length === 0 ? (
                <div className="py-6 text-center text-xs text-muted-foreground">No matching teammates.</div>
              ) : (
                teammates.map((u) => {
                  const picked = selectedIds.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => toggleMember(u.id)}
                      className={cn(
                        'w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer',
                        picked ? 'border-primary bg-primary/10' : 'border-border bg-card hover:bg-accent/50'
                      )}
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-foreground truncate">
                          {u.fullName || u.email}
                        </div>
                        <div className="text-xs text-muted-foreground truncate">{u.email}</div>
                      </div>
                      <span className="text-xs font-semibold text-primary">
                        {picked ? 'Added' : 'Add'}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" size="sm" onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!name.trim() || selectedIds.length === 0 || mutation.isPending}
              onClick={() => mutation.mutate()}
            >
              {mutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
              Create Group
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface GroupInfoDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  detail: ChatRoomDetail | undefined;
  directory: ChatDirectoryUser[];
  currentUserId: string;
  onLeftGroup: () => void;
}

export function GroupInfoDialog({
  open,
  onOpenChange,
  detail,
  directory,
  currentUserId,
  onLeftGroup,
}: GroupInfoDialogProps) {
  const queryClient = useQueryClient();
  const [draftName, setDraftName] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<
    | { type: 'leave' }
    | { type: 'remove'; userId: string; label: string }
    | { type: 'transfer'; userId: string; label: string }
    | { type: 'revokeShare'; quoteId: string; shareId: string }
    | null
  >(null);

  const roomId = detail?.room.id;
  const groupName = draftName ?? (detail?.room.name || '');
  const canManage = Boolean(detail?.room.canManage);
  const memberIds = new Set((detail?.members || []).map((m) => m.userId));
  const addable = directory.filter((u) => u.isActive && !memberIds.has(u.id));

  const patchMutation = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      await API.patch(`/chat/rooms/${roomId}`, payload);
    },
    onSuccess: () => {
      setDraftName(null);
      setConfirmAction(null);
      toast.success('Group updated');
      void queryClient.invalidateQueries({ queryKey: ['chat', 'room', roomId] });
      void queryClient.invalidateQueries({ queryKey: ['chat', 'rooms'] });
    },
    onError: (err: unknown) => {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Failed to update group');
    },
  });

  const revokeShareMutation = useMutation({
    mutationFn: async ({ quoteId, shareId }: { quoteId: string; shareId: string }) => {
      await API.delete(`/quotes/${encodeURIComponent(quoteId)}/shares/${encodeURIComponent(shareId)}`);
    },
    onSuccess: () => {
      setConfirmAction(null);
      toast.success('Group quote read-only access revoked.');
      void queryClient.invalidateQueries({ queryKey: ['chat', 'room', roomId] });
      void queryClient.invalidateQueries({ queryKey: ['chat'] });
    },
    onError: (err: unknown) => {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      toast.error(msg || 'Failed to revoke quote share');
    },
  });

  const leaveMutation = useMutation({
    mutationFn: async () => {
      await API.post(`/chat/rooms/${roomId}/leave`);
    },
    onSuccess: () => {
      setConfirmAction(null);
      toast.success('You left the group');
      void queryClient.invalidateQueries({ queryKey: ['chat', 'rooms'] });
      onOpenChange(false);
      onLeftGroup();
    },
    onError: () => toast.error('Failed to leave group'),
  });

  if (!detail) return null;

  const activeShares = detail.activeShares ?? [];

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setDraftName(null);
          setConfirmAction(null);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md rounded-2xl max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Users className="h-4 w-4 text-primary" />
            Group Details &amp; Members
          </DialogTitle>
          <DialogDescription>
            {canManage
              ? 'Manage group name, membership, active quote shares, and ownership.'
              : 'View active group members and shared quotes.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {canManage && (
            <div className="flex gap-2">
              <input
                type="text"
                value={groupName}
                maxLength={80}
                onChange={(e) => setDraftName(e.target.value)}
                aria-label="Group name"
                className="flex-1 h-9 rounded-xl border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
              />
              <Button
                size="sm"
                disabled={!groupName.trim() || groupName.trim() === (detail.room.name || '') || patchMutation.isPending}
                onClick={() => patchMutation.mutate({ name: groupName.trim() })}
              >
                Save
              </Button>
            </div>
          )}

          {/* Inline Confirmation Banner for Destructive / Ownership Actions */}
          {confirmAction && (
            <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 space-y-2 text-xs">
              <div className="font-semibold text-foreground">
                {confirmAction.type === 'leave' && 'Leave this group chat? You will lose access to any room-scoped quote shares.'}
                {confirmAction.type === 'remove' &&
                  `Remove ${confirmAction.label} from this group? Their past messages remain visible, and room-scoped quote access will be revoked immediately.`}
                {confirmAction.type === 'transfer' &&
                  `Transfer group ownership to ${confirmAction.label}?`}
                {confirmAction.type === 'revokeShare' &&
                  'Revoke this group-wide read-only quote share immediately?'}
              </div>
              <div className="flex justify-end gap-2">
                <Button size="xs" variant="outline" onClick={() => setConfirmAction(null)}>
                  Cancel
                </Button>
                <Button
                  size="xs"
                  variant={confirmAction.type === 'transfer' ? 'default' : 'destructive'}
                  disabled={patchMutation.isPending || leaveMutation.isPending || revokeShareMutation.isPending}
                  onClick={() => {
                    if (confirmAction.type === 'leave') leaveMutation.mutate();
                    else if (confirmAction.type === 'remove')
                      patchMutation.mutate({ removeMemberId: confirmAction.userId });
                    else if (confirmAction.type === 'transfer')
                      patchMutation.mutate({ transferOwnerId: confirmAction.userId });
                    else if (confirmAction.type === 'revokeShare')
                      revokeShareMutation.mutate({
                        quoteId: confirmAction.quoteId,
                        shareId: confirmAction.shareId,
                      });
                  }}
                >
                  Confirm
                </Button>
              </div>
            </div>
          )}

          <div className="space-y-1.5 max-h-56 overflow-y-auto">
            {detail.members.map((m) => (
              <div
                key={m.userId}
                className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-foreground flex items-center gap-1.5 truncate">
                    {m.fullName || m.email}
                    {m.memberRole === 'owner' && (
                      <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                        <Crown className="h-2.5 w-2.5" /> Owner
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground truncate">{m.email}</div>
                </div>
                {canManage && m.userId !== currentUserId && (
                  <div className="flex items-center gap-1 shrink-0">
                    {m.memberRole !== 'owner' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        title="Transfer ownership"
                        aria-label={`Transfer ownership to ${m.fullName || m.email}`}
                        disabled={patchMutation.isPending}
                        onClick={() =>
                          setConfirmAction({
                            type: 'transfer',
                            userId: m.userId,
                            label: m.fullName || m.email,
                          })
                        }
                        className="h-7 px-2 text-[11px]"
                      >
                        <Crown className="h-3 w-3" />
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      title="Remove member"
                      aria-label={`Remove ${m.fullName || m.email}`}
                      disabled={patchMutation.isPending}
                      onClick={() =>
                        setConfirmAction({
                          type: 'remove',
                          userId: m.userId,
                          label: m.fullName || m.email,
                        })
                      }
                      className="h-7 px-2 text-destructive hover:text-destructive"
                    >
                      <UserMinus className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>

          {activeShares.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <ShieldAlert className="h-3.5 w-3.5 text-primary" />
                Active Group Quote Shares ({activeShares.length})
              </div>
              <div className="max-h-36 overflow-y-auto space-y-1.5">
                {activeShares.map((share) => (
                  <div
                    key={share.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 px-2.5 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-semibold text-foreground truncate">
                        Quote #{share.quoteId.slice(0, 8).toUpperCase()}
                      </div>
                      <div className="text-[11px] text-muted-foreground truncate">
                        Shared by {share.grantedByName} · {new Date(share.createdAt).toLocaleDateString()}
                      </div>
                    </div>
                    {(canManage || share.grantedBy === currentUserId) && (
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={revokeShareMutation.isPending}
                        onClick={() =>
                          setConfirmAction({
                            type: 'revokeShare',
                            quoteId: share.quoteId,
                            shareId: share.id,
                          })
                        }
                        className="text-destructive hover:text-destructive shrink-0"
                        title="Revoke group read-only share"
                      >
                        <Trash2 className="h-3 w-3 mr-1" /> Revoke
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {canManage && addable.length > 0 && (
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Add Teammates
              </div>
              <div className="max-h-36 overflow-y-auto space-y-1">
                {addable.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    disabled={patchMutation.isPending}
                    onClick={() => patchMutation.mutate({ addMemberIds: [u.id] })}
                    className="w-full flex items-center justify-between rounded-lg border border-border/70 bg-muted/30 px-2.5 py-1.5 text-xs hover:bg-accent/60 cursor-pointer"
                  >
                    <span className="font-medium text-foreground truncate">{u.fullName || u.email}</span>
                    <span className="inline-flex items-center gap-1 text-primary font-semibold">
                      <UserPlus className="h-3 w-3" /> Add
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-between items-center border-t border-border pt-3">
            <Button
              size="sm"
              variant="destructive"
              disabled={leaveMutation.isPending}
              onClick={() => setConfirmAction({ type: 'leave' })}
            >
              <LogOut className="h-3.5 w-3.5 mr-1.5" />
              Leave Group
            </Button>
            <Button size="sm" variant="outline" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

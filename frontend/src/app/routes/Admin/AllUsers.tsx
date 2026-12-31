import { useEffect, useState, useCallback } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
    ALL_ACTIVE_DOOR_SERIES,
    type ActiveDoorSeries,
    type UserRole,
} from '@sliding-doors/shared';
import API from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { Button } from '@/components/ui/button';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Input } from '@/components/ui/input';
import { SearchInput } from '@/components/ui/search-input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
    Check,
    Crown,
    Edit2,
    Loader2,
    Lock,
    RefreshCw,
    Shield,
    Trash2,
    User,
    UserPlus,
    X,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';

type UserData = {
    id: string;
    email?: string;
    fullName?: string | null;
    role: UserRole;
    allowedSeries: ActiveDoorSeries[];
    created_at: string;
    last_sign_in_at?: string;
};

const updateUserSchema = z.object({
    email: z.string().email().optional(),
    password: z.string().min(8, 'Password must be at least 8 characters').optional().or(z.literal('')),
    role: z.enum(['user', 'admin', 'sysadmin']),
});

type UpdateUserFormValues = z.infer<typeof updateUserSchema>;

export default function AllUsers() {
    const navigate = useNavigate();
    const { user: currentUser } = useAuth();
    const isSysAdmin = currentUser?.role === 'sysadmin';

    const [users, setUsers] = useState<UserData[]>([]);
    const [loading, setLoading] = useState(true);
    const [fetchError, setFetchError] = useState<string | null>(null);
    const [searchTerm, setSearchTerm] = useState('');
    const [updatingAccessId, setUpdatingAccessId] = useState<string | null>(null);

    const [editingUser, setEditingUser] = useState<UserData | null>(null);
    const [isEditOpen, setIsEditOpen] = useState(false);

    const [deletingUser, setDeletingUser] = useState<UserData | null>(null);
    const [isDeleteOpen, setIsDeleteOpen] = useState(false);
    const [isDeletingUser, setIsDeletingUser] = useState(false);

    const { register, handleSubmit, setValue, reset, watch, formState: { errors, isSubmitting } } = useForm<UpdateUserFormValues>({
        resolver: zodResolver(updateUserSchema),
    });

    const editRoleValue = watch('role');

    const fetchUsers = useCallback(async () => {
        setLoading(true);
        setFetchError(null);
        try {
            const { data } = await API.get('/admin/users/listUsers');
            setUsers(data);
        } catch (error) {
            console.error('Failed to fetch users', error);
            setFetchError('Failed to load users. Please retry.');
            toast.error('Failed to load users.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchUsers();
    }, [fetchUsers]);

    const normalizedSearch = searchTerm.trim().toLowerCase();
    const filteredUsers = normalizedSearch
        ? users.filter(
              (u) =>
                  u.email?.toLowerCase().includes(normalizedSearch) ||
                  u.fullName?.toLowerCase().includes(normalizedSearch)
          )
        : users;

    const canEditTarget = (target: UserData): boolean => {
        if (isSysAdmin) return true;
        return target.role === 'user';
    };

    const canDeleteTarget = (target: UserData): boolean => {
        if (target.id === currentUser?.id) return false;
        if (isSysAdmin) return true;
        return target.role === 'user';
    };

    const handleEditClick = (target: UserData) => {
        if (!canEditTarget(target)) return;
        setEditingUser(target);
        reset({
            email: target.email ?? '',
            role: target.role,
            password: '',
        });
        setIsEditOpen(true);
    };

    const handleDeleteClick = (target: UserData) => {
        if (!canDeleteTarget(target)) return;
        setDeletingUser(target);
        setIsDeleteOpen(true);
    };

    const handleToggleSeries = async (target: UserData, series: ActiveDoorSeries) => {
        if (!isSysAdmin || target.role === 'sysadmin') return;
        if (updatingAccessId?.startsWith(`${target.id}:`)) return;
        const current = target.allowedSeries || [...ALL_ACTIVE_DOOR_SERIES];
        const hasSeries = current.includes(series);
        const next = hasSeries ? current.filter((s) => s !== series) : [...current, series];

        if (next.length === 0) {
            toast.error('Every user must have at least one product series enabled.');
            return;
        }

        setUpdatingAccessId(`${target.id}:${series}`);
        try {
            await API.patch(`/admin/users/${target.id}/access`, { allowedSeries: next });
            setUsers((prev) =>
                prev.map((u) => (u.id === target.id ? { ...u, allowedSeries: next } : u))
            );
            toast.success(`Updated ${target.email}'s access to ${next.join(', ')}`);
        } catch (err: unknown) {
            const axiosErr = err as { response?: { data?: { error?: string } } };
            toast.error(axiosErr.response?.data?.error || 'Could not update product access.');
        } finally {
            setUpdatingAccessId(null);
        }
    };

    const onEditSubmit = async (data: UpdateUserFormValues) => {
        if (!editingUser) return;
        try {
            const payload: Record<string, unknown> = {};
            if (isSysAdmin || data.role === 'user') payload.role = data.role;
            if (data.email && data.email !== editingUser.email) payload.email = data.email;
            if (data.password && data.password.length >= 8) payload.password = data.password;

            await API.put(`/admin/users/${editingUser.id}`, payload);
            toast.success('User updated successfully.');
            setIsEditOpen(false);
            fetchUsers();
        } catch (err: unknown) {
            console.error('Update failed', err);
            const axiosErr = err as { response?: { data?: { error?: string } } };
            toast.error(axiosErr.response?.data?.error || 'Could not update user.');
        }
    };

    const onDeleteConfirm = async () => {
        if (!deletingUser || isDeletingUser) return;
        setIsDeletingUser(true);
        try {
            await API.delete(`/admin/users/${deletingUser.id}`);
            toast.success('User deleted successfully.');
            setIsDeleteOpen(false);
            setDeletingUser(null);
            fetchUsers();
        } catch (err: unknown) {
            console.error('Delete failed', err);
            const axiosErr = err as { response?: { data?: { error?: string } } };
            toast.error(axiosErr.response?.data?.error || 'Could not delete user.');
        } finally {
            setIsDeletingUser(false);
        }
    };

    const renderRoleBadge = (role: UserRole) => {
        if (role === 'sysadmin') {
            return (
                <Badge className="gap-1 bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/20">
                    <Crown className="w-3 h-3" /> SysAdmin
                </Badge>
            );
        }
        if (role === 'admin') {
            return (
                <Badge variant="default" className="gap-1">
                    <Shield className="w-3 h-3" /> Admin
                </Badge>
            );
        }
        return (
            <Badge variant="secondary" className="gap-1">
                <User className="w-3 h-3" /> Sales Rep
            </Badge>
        );
    };

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap justify-between items-center gap-4 bg-card border border-border rounded-2xl p-5 shadow-xs">
                <div>
                    <h2 className="text-2xl font-bold text-foreground">User Management</h2>
                    <p className="text-sm text-muted-foreground">
                        {isSysAdmin
                            ? 'Manage all accounts, roles, and per-user product series access'
                            : 'View accounts and manage sales rep (User) accounts'}
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    <Button onClick={fetchUsers} variant="outline" disabled={loading}>
                        <RefreshCw className={`mr-2 h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
                    </Button>
                    <Button onClick={() => navigate('/admin/create-user')}>
                        <UserPlus className="mr-2 h-4 w-4" /> Create User
                    </Button>
                </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 min-w-0 max-w-full">
                <SearchInput
                    value={searchTerm}
                    onChange={setSearchTerm}
                    placeholder="Search users by name or email..."
                    collapsedWidth={240}
                    expandedWidth={340}
                    resultBadge={normalizedSearch ? filteredUsers.length : null}
                />
            </div>

            <div className="rounded-xl border border-border bg-card overflow-x-auto shadow-xs">
                <Table className="min-w-[600px]">
                    <TableHeader className="bg-muted/60">
                        <TableRow className="border-b border-border hover:bg-transparent">
                            <TableHead className="text-muted-foreground font-semibold">User</TableHead>
                            <TableHead className="text-muted-foreground font-semibold">Role</TableHead>
                            <TableHead className="text-muted-foreground font-semibold">Product Access</TableHead>
                            <TableHead className="text-muted-foreground font-semibold">Last Active</TableHead>
                            <TableHead className="text-muted-foreground font-semibold text-right">Actions</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {loading ? (
                            <TableRow>
                                <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                                    <Loader2 className="h-6 w-6 animate-spin mx-auto text-primary" />
                                </TableCell>
                            </TableRow>
                        ) : fetchError && users.length === 0 ? (
                            <TableRow>
                                <TableCell colSpan={5} className="h-28 text-center">
                                    <div className="flex flex-col items-center justify-center gap-2">
                                        <span className="text-sm text-destructive">{fetchError}</span>
                                        <Button type="button" size="sm" variant="outline" onClick={() => void fetchUsers()}>
                                            <RefreshCw className="mr-1.5 h-3.5 w-3.5" /> Retry
                                        </Button>
                                    </div>
                                </TableCell>
                            </TableRow>
                        ) : filteredUsers.length === 0 ? (
                            <TableRow>
                                <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                                    No users found.
                                </TableCell>
                            </TableRow>
                        ) : (
                            filteredUsers.map((target) => {
                                const editable = canEditTarget(target);
                                const deletable = canDeleteTarget(target);
                                const allowed = target.allowedSeries || [...ALL_ACTIVE_DOOR_SERIES];

                                return (
                                    <TableRow key={target.id} className="border-b border-border hover:bg-muted/40">
                                        <TableCell>
                                            <div className="flex flex-col">
                                                <span className="font-medium text-foreground">
                                                    {target.fullName?.trim() || target.email}
                                                </span>
                                                <span className="text-xs text-muted-foreground">
                                                    {target.fullName?.trim() ? `${target.email} · ` : ''}
                                                    <span className="font-mono">ID: {target.id.slice(0, 8)}...</span>
                                                </span>
                                            </div>
                                        </TableCell>
                                        <TableCell>{renderRoleBadge(target.role)}</TableCell>
                                        <TableCell>
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                {ALL_ACTIVE_DOOR_SERIES.map((series) => {
                                                    const enabled = target.role === 'sysadmin' || allowed.includes(series);
                                                    const busy = updatingAccessId === `${target.id}:${series}`;
                                                    const userBusy = Boolean(updatingAccessId?.startsWith(`${target.id}:`));
                                                    const canToggle = isSysAdmin && target.role !== 'sysadmin';

                                                    if (!canToggle) {
                                                        return (
                                                            <span
                                                                key={series}
                                                                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold border ${
                                                                    enabled
                                                                        ? 'bg-primary/10 text-primary border-primary/25'
                                                                        : 'bg-muted/50 text-muted-foreground/60 border-border line-through'
                                                                }`}
                                                            >
                                                                {enabled ? (
                                                                    <Check className="h-2.5 w-2.5" aria-hidden="true" />
                                                                ) : (
                                                                    <X className="h-2.5 w-2.5" aria-hidden="true" />
                                                                )}
                                                                {series}
                                                            </span>
                                                        );
                                                    }

                                                    return (
                                                        <button
                                                            key={series}
                                                            type="button"
                                                            disabled={userBusy}
                                                            aria-pressed={enabled}
                                                            onClick={() => void handleToggleSeries(target, series)}
                                                            title={`Click to ${enabled ? 'revoke' : 'grant'} ${series} access`}
                                                            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold border transition-colors cursor-pointer disabled:opacity-60 ${
                                                                enabled
                                                                    ? 'bg-primary/12 text-primary border-primary/35 hover:bg-primary/20'
                                                                    : 'bg-muted/50 text-muted-foreground border-border hover:bg-accent hover:text-foreground'
                                                            }`}
                                                        >
                                                            {busy ? (
                                                                <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                                            ) : enabled ? (
                                                                <Check className="h-2.5 w-2.5" aria-hidden="true" />
                                                            ) : (
                                                                <X className="h-2.5 w-2.5" aria-hidden="true" />
                                                            )}
                                                            {series}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </TableCell>
                                        <TableCell className="text-muted-foreground">
                                            {target.last_sign_in_at
                                                ? new Date(target.last_sign_in_at).toLocaleDateString()
                                                : 'Never'}
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <div className="flex justify-end items-center gap-2">
                                                {editable ? (
                                                    <Button
                                                        variant="ghost"
                                                        size="icon"
                                                        className="h-8 w-8 text-primary"
                                                        onClick={() => handleEditClick(target)}
                                                        title="Edit user"
                                                        aria-label={`Edit ${target.email || 'user'}`}
                                                    >
                                                        <Edit2 className="h-4 w-4" />
                                                    </Button>
                                                ) : (
                                                    <span
                                                        tabIndex={0}
                                                        role="img"
                                                        aria-label="Only SysAdmin can edit Admin or SysAdmin accounts"
                                                        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                                        title="Only SysAdmin can edit Admin or SysAdmin accounts"
                                                    >
                                                        <Lock className="h-3.5 w-3.5" />
                                                    </span>
                                                )}
                                                {deletable && (
                                                    <Button
                                                        variant="ghost"
                                                        size="icon"
                                                        className="h-8 w-8 text-destructive hover:bg-destructive/10"
                                                        onClick={() => handleDeleteClick(target)}
                                                        title="Delete user"
                                                        aria-label={`Delete ${target.email || 'user'}`}
                                                    >
                                                        <Trash2 className="h-4 w-4" />
                                                    </Button>
                                                )}
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                );
                            })
                        )}
                    </TableBody>
                </Table>
            </div>

            <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
                <DialogContent className="bg-card border-border text-foreground sm:max-w-md">
                    <DialogHeader className="pr-10 text-left">
                        <DialogTitle>Edit User</DialogTitle>
                        <DialogDescription>
                            Update user details. Leave password blank to keep current password (min. 8 characters if changing).
                        </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleSubmit(onEditSubmit)} className="space-y-4 py-4">
                        <div className="space-y-2">
                            <Label htmlFor="email">Email</Label>
                            <Input id="email" {...register('email')} className="bg-background border-input" />
                            {errors.email && <p className="text-xs text-destructive">{errors.email.message}</p>}
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="role">Role</Label>
                            <Select
                                onValueChange={(val) => setValue('role', val as UserRole)}
                                value={editRoleValue || editingUser?.role}
                                disabled={!isSysAdmin || editingUser?.id === currentUser?.id}
                            >
                                <SelectTrigger id="role" className="bg-background border-input">
                                    <SelectValue placeholder="Select role" />
                                </SelectTrigger>
                                <SelectContent className="bg-popover border-border text-popover-foreground">
                                    <SelectItem value="user">User (Sales Rep)</SelectItem>
                                    {isSysAdmin && <SelectItem value="admin">Admin</SelectItem>}
                                    {isSysAdmin && <SelectItem value="sysadmin">SysAdmin</SelectItem>}
                                </SelectContent>
                            </Select>
                            {!isSysAdmin && (
                                <p className="text-[11px] text-muted-foreground">
                                    Only SysAdmin can promote accounts to Admin or SysAdmin.
                                </p>
                            )}
                            {errors.role && <p className="text-xs text-destructive">{errors.role.message}</p>}
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="password">New Password (Optional)</Label>
                            <Input
                                id="password"
                                type="password"
                                {...register('password')}
                                className="bg-background border-input"
                                placeholder="Minimum 8 characters"
                            />
                            {errors.password && <p className="text-xs text-destructive">{errors.password.message}</p>}
                        </div>
                        <DialogFooter>
                            <Button type="button" variant="ghost" onClick={() => setIsEditOpen(false)}>
                                Cancel
                            </Button>
                            <Button type="submit" disabled={isSubmitting}>
                                {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save Changes'}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            <AlertDialog open={isDeleteOpen} onOpenChange={(open) => !isDeletingUser && setIsDeleteOpen(open)}>
                <AlertDialogContent className="bg-card border-border text-foreground">
                    <AlertDialogHeader>
                        <AlertDialogTitle className="text-destructive">Are you sure?</AlertDialogTitle>
                        <AlertDialogDescription>
                            This action cannot be undone. This will permanently delete the user
                            <span className="font-bold text-foreground px-1">{deletingUser?.email}</span>
                            and remove their access.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={isDeletingUser}>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                            disabled={isDeletingUser}
                            onClick={(e) => {
                                e.preventDefault();
                                void onDeleteConfirm();
                            }}
                            className="bg-destructive text-white hover:bg-destructive/90"
                        >
                            {isDeletingUser ? (
                                <>
                                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> Deleting...
                                </>
                            ) : (
                                'Delete User'
                            )}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}

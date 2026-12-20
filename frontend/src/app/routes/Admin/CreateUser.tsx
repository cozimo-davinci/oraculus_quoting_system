import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
    ALL_ACTIVE_DOOR_SERIES,
    type ActiveDoorSeries,
    type UserRole,
} from '@sliding-doors/shared';
import API from '@/services/api';
import { useAuth } from '@/context/AuthContext';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardContent, CardFooter } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { UserPlus, Mail, Lock, Shield, Loader2, AlertCircle, CheckCircle, ArrowLeft, Layers } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useNavigate } from 'react-router-dom';

const createUserSchema = z.object({
    email: z.string().email('Invalid email address'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    role: z.enum(['user', 'admin', 'sysadmin']),
});

type CreateUserFormValues = z.infer<typeof createUserSchema>;

export default function CreateUser() {
    const { user: currentUser } = useAuth();
    const isSysAdmin = currentUser?.role === 'sysadmin';

    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [allowedSeries, setAllowedSeries] = useState<ActiveDoorSeries[]>([...ALL_ACTIVE_DOOR_SERIES]);

    const { register, handleSubmit, setValue, watch, reset, formState: { errors } } = useForm<CreateUserFormValues>({
        resolver: zodResolver(createUserSchema),
        defaultValues: {
            role: 'user',
        },
    });

    const navigate = useNavigate();
    const selectedRole = watch('role');

    const toggleSeries = (series: ActiveDoorSeries) => {
        setAllowedSeries((prev) => {
            const exists = prev.includes(series);
            if (exists && prev.length === 1) return prev;
            return exists ? prev.filter((s) => s !== series) : [...prev, series];
        });
    };

    const onSubmit = async (data: CreateUserFormValues) => {
        setLoading(true);
        setError(null);
        setSuccess(null);
        try {
            const payload: Record<string, unknown> = {
                email: data.email,
                password: data.password,
                role: isSysAdmin ? data.role : 'user',
            };
            if (isSysAdmin && data.role !== 'sysadmin') {
                payload.allowedSeries = allowedSeries;
            }
            await API.post('/admin/users/createUser', payload);
            setSuccess(`Successfully created ${payload.role} user: ${data.email}`);
            reset({ email: '', password: '', role: 'user' });
            setAllowedSeries([...ALL_ACTIVE_DOOR_SERIES]);
        } catch (err: unknown) {
            console.error('Create user error:', err);
            const axiosErr = err as { response?: { data?: { error?: string | Array<{ message: string }> } } };
            const msg = axiosErr.response?.data?.error || 'Failed to create user';
            setError(Array.isArray(msg) ? msg.map((e) => e.message).join(', ') : msg);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="min-h-[80vh] flex items-center justify-center p-4">
            <div className="w-full max-w-md">
                <Card className="bg-card border-border shadow-lg rounded-2xl">
                    <CardHeader className="text-center space-y-2 pb-6">
                        <div className="mx-auto w-12 h-12 bg-primary/10 rounded-xl flex items-center justify-center border border-primary/20 mb-2">
                            <UserPlus className="w-5 h-5 text-primary" />
                        </div>
                        <h1 className="text-2xl font-bold tracking-tight text-foreground">Create User</h1>
                        <p className="text-sm text-muted-foreground">Add a new team member to the quoting workspace</p>
                    </CardHeader>

                    <CardContent>
                        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                            {error && (
                                <Alert variant="destructive">
                                    <AlertCircle className="h-4 w-4" />
                                    <AlertDescription>{error}</AlertDescription>
                                </Alert>
                            )}

                            {success && (
                                <Alert className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                                    <CheckCircle className="h-4 w-4" />
                                    <AlertDescription>{success}</AlertDescription>
                                </Alert>
                            )}

                            <div className="space-y-2">
                                <Label htmlFor="email">Email</Label>
                                <div className="relative">
                                    <Mail className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
                                    <Input
                                        id="email"
                                        type="email"
                                        placeholder="user@company.com"
                                        className="pl-9 h-11 bg-background border-input"
                                        {...register('email')}
                                    />
                                </div>
                                {errors.email && <p className="text-xs text-destructive">{errors.email.message}</p>}
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="password">Password</Label>
                                <div className="relative">
                                    <Lock className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
                                    <Input
                                        id="password"
                                        type="password"
                                        placeholder="Minimum 8 characters"
                                        className="pl-9 h-11 bg-background border-input"
                                        {...register('password')}
                                    />
                                </div>
                                {errors.password && <p className="text-xs text-destructive">{errors.password.message}</p>}
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="role">Role</Label>
                                <div className="relative">
                                    <Shield className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground z-10 pointer-events-none" />
                                    <Select
                                        onValueChange={(val) => setValue('role', val as UserRole)}
                                        value={selectedRole}
                                        disabled={!isSysAdmin}
                                    >
                                        <SelectTrigger className="pl-9 h-11 bg-background border-input">
                                            <SelectValue placeholder="Select a role" />
                                        </SelectTrigger>
                                        <SelectContent className="bg-popover border-border text-popover-foreground">
                                            <SelectItem value="user">User (Sales Rep)</SelectItem>
                                            {isSysAdmin && <SelectItem value="admin">Admin</SelectItem>}
                                            {isSysAdmin && <SelectItem value="sysadmin">SysAdmin</SelectItem>}
                                        </SelectContent>
                                    </Select>
                                </div>
                                {!isSysAdmin && (
                                    <p className="text-[11px] text-muted-foreground">
                                        Admins can create standard User accounts. Only SysAdmin can create Admin accounts or customize product series access.
                                    </p>
                                )}
                                {errors.role && <p className="text-xs text-destructive">{errors.role.message}</p>}
                            </div>

                            {isSysAdmin && selectedRole !== 'sysadmin' && (
                                <div className="space-y-2">
                                    <Label className="flex items-center gap-1.5">
                                        <Layers className="h-3.5 w-3.5 text-primary" /> Allowed Product Series
                                    </Label>
                                    <div className="flex gap-2">
                                        {ALL_ACTIVE_DOOR_SERIES.map((series) => {
                                            const active = allowedSeries.includes(series);
                                            return (
                                                <button
                                                    key={series}
                                                    type="button"
                                                    onClick={() => toggleSeries(series)}
                                                    className={`flex-1 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                                                        active
                                                            ? 'border-primary bg-primary/12 text-primary'
                                                            : 'border-border bg-background text-muted-foreground hover:bg-accent'
                                                    }`}
                                                >
                                                    {series === 'Capri' ? 'Capri 3.0' : 'Amalfi 1.0'}
                                                </button>
                                            );
                                        })}
                                    </div>
                                    <p className="text-[11px] text-muted-foreground">
                                        At least one series must remain enabled.
                                    </p>
                                </div>
                            )}

                            <div className="flex justify-end pt-2">
                                <Button type="submit" className="w-fit h-10 px-6 font-semibold" disabled={loading}>
                                    {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : 'Create User'}
                                </Button>
                            </div>
                        </form>
                    </CardContent>
                    <CardFooter className="justify-center">
                        <Button variant="outline" className="w-fit px-5" onClick={() => navigate('/all-users')}>
                            <ArrowLeft className="w-4 h-4 mr-2" /> Back to Users
                        </Button>
                    </CardFooter>
                </Card>
            </div>
        </div>
    );
}

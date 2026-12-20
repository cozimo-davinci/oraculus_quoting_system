-- Allow authenticated role to invoke get_user_role() inside Postgres RLS policies
GRANT EXECUTE ON FUNCTION public.get_user_role() TO authenticated;

-- Permisos de la Data API (staging). Los proyectos Supabase nuevos ya no conceden
-- privilegios automáticos sobre tablas creadas por SQL; se replica el esquema clásico
-- de Supabase (el de producción). El acceso real lo sigue limitando RLS (activo en todo
-- public); service_role (backend) lo omite.
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;
grant execute on all functions in schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

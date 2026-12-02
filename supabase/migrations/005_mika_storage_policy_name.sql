-- Rename the installed Storage policy without touching its permissions or contents.
do $$
begin
  if exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'lumen_own_objects'
  ) and not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'mika_own_objects'
  ) then
    alter policy "lumen_own_objects" on storage.objects rename to "mika_own_objects";
  end if;
end $$;

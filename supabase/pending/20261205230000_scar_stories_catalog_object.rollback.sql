-- Rollback for 20261205230000_scar_stories_catalog_object.sql: the song's object stops being live.
-- (The row is kept and set archived so any live-room reference to it stays resolvable.)
update public.music_catalog_objects set status='archived', updated_at=now()
 where catalog_key = 'equity-uprise:scar-stories';

-- Scar Stories on the Docket 516R album (Equity Uprise), added to the shelf 2026-12-05 (owner, 2026-12-05: "The fifth
-- song is gonna be called Scar Stories"; Angel Kastro ft. Pax Tha Collector, McCluster & Ocho, prod. Pax Tha Collector,
-- per data/action/docket-516r-archive.json): the shelf song becomes a live discovery object like every other shelf song
-- (supabase/migrations/20261003233747_action_network_live_governance_v1.sql).
-- PENDING: apply with the release of data/albums.json that adds it.
-- Rollback: 20261205230000_scar_stories_catalog_object.rollback.sql
insert into public.music_catalog_objects(catalog_key,album_slug,album_title,track_title,artist_name,credit_line,audio_path,artwork_path,canonical_url,source_kind,status)
values ('equity-uprise:scar-stories','equity-uprise','Docket 516R','Scar Stories','Equity Uprise','Angel Kastro ft. Pax Tha Collector, McCluster & Ocho · prod. Pax Tha Collector','assets/audio/scar-stories.mp3','assets/img/equity-uprise-logo.webp','https://matthew.mccluster.org/album.html?album=equity-uprise&t=Scar%20Stories','site_catalog','active')
on conflict(catalog_key) do update set album_slug=excluded.album_slug,album_title=excluded.album_title,track_title=excluded.track_title,
 artist_name=excluded.artist_name,credit_line=excluded.credit_line,audio_path=excluded.audio_path,artwork_path=excluded.artwork_path,
 canonical_url=excluded.canonical_url,source_kind=excluded.source_kind,status=excluded.status,updated_at=now();

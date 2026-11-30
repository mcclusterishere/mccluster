-- Private staging only: turn off the route first. Existing memberships persist.
begin;
drop function public.eu_creator_invite_rpc(text,text,uuid,text);
drop table public.eu_creator_invite_links;
commit;

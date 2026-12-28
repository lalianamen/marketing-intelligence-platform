-- Google Search ads: a campaign made of words and texts, without a file from the Media library.
-- search: { groups: [{ name, keywords, headlines, descriptions }], match, negatives, callouts, maxClick }.
-- null: an ad with a picture or a video, as before (it still needs at least one file).
alter table public.studio_campaigns
  add column search jsonb
    check (search is null or (jsonb_typeof(search) = 'object' and pg_column_size(search) <= 65536));

alter table public.studio_campaigns drop constraint if exists studio_campaigns_media_ids_check;
alter table public.studio_campaigns
  add constraint studio_campaigns_media_ids_check
    check (cardinality(media_ids) <= 10 and (search is not null or cardinality(media_ids) >= 1));

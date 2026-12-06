-- Extend official Current Affairs source feeds to include Akashvani (AIR News) RSS categories.
ALTER TABLE ca_source_feeds DROP CONSTRAINT IF EXISTS ca_source_feeds_id_check;
ALTER TABLE ca_source_feeds ADD CONSTRAINT ca_source_feeds_id_check CHECK (
  id = ANY (ARRAY[
    'rbi-press',
    'rbi-notifications',
    'pib-releases',
    'mizoram-dipr',
    'air-national',
    'air-international',
    'air-sports',
    'air-business'
  ])
);

INSERT INTO ca_source_feeds (id, title, enabled) VALUES
  ('air-national', 'AIR News · National (Akashvani)', true),
  ('air-international', 'AIR News · International (Akashvani)', true),
  ('air-sports', 'AIR News · Sports (Akashvani)', true),
  ('air-business', 'AIR News · Business (Akashvani)', true)
ON CONFLICT (id) DO UPDATE SET title = excluded.title, enabled = true;

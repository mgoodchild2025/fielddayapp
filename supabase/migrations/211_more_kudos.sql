-- Four more kudos kinds: Mic drop, Psychological warfare, Rent free, Red card risk.
ALTER TABLE public.kudos DROP CONSTRAINT IF EXISTS kudos_kind_check;
ALTER TABLE public.kudos ADD CONSTRAINT kudos_kind_check CHECK (kind IN (
  'great_play', 'hustle', 'good_sport', 'teammate', 'clutch', 'leader',
  'mic_drop', 'mind_games', 'rent_free', 'red_card_risk'
));

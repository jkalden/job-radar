-- migrate:up

-- Model calls that are not job scoring (the weekly employer search) and their
-- cost. The monthly budget counts these together with evaluation_attempts.
CREATE TABLE api_costs (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  purpose    text NOT NULL CHECK (purpose IN ('discovery')),
  model      text,
  searches   integer NOT NULL DEFAULT 0,
  cost_usd   numeric(12, 8) NOT NULL DEFAULT 0,
  problems   text[] NOT NULL DEFAULT '{}',
  found      integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- When the employer search last looked for this company's job page.
ALTER TABLE companies ADD COLUMN searched_at timestamptz;

-- All model spend of the current local month (scoring and search), in USD.
CREATE VIEW model_spend_this_month AS
SELECT COALESCE((SELECT sum(ea.cost_usd) FROM evaluation_attempts ea
                 WHERE date_trunc('month', ea.created_at AT TIME ZONE tz.value) = date_trunc('month', now() AT TIME ZONE tz.value)), 0)
     + COALESCE((SELECT sum(ac.cost_usd) FROM api_costs ac
                 WHERE date_trunc('month', ac.created_at AT TIME ZONE tz.value) = date_trunc('month', now() AT TIME ZONE tz.value)), 0) AS usd
FROM app_settings tz
WHERE tz.key = 'timezone';

-- migrate:down

DROP VIEW model_spend_this_month;
ALTER TABLE companies DROP COLUMN searched_at;
DROP TABLE api_costs;

CREATE TABLE social_network_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  networks jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1
);

INSERT INTO social_network_settings (networks) VALUES (
  '{
    "linkedin": {"url": "https://www.linkedin.com/company/get-automated-ai/", "visible": true},
    "facebook": {"url": "https://www.facebook.com/getautomatedai/", "visible": true},
    "instagram": {"url": "", "visible": false}
  }'::jsonb
);

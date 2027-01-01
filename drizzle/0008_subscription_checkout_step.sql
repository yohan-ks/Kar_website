ALTER TABLE subscription_accounts ADD COLUMN checkout_step TEXT NOT NULL DEFAULT '';
ALTER TABLE subscription_accounts ADD COLUMN team_size INTEGER NOT NULL DEFAULT 0;
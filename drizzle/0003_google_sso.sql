CREATE TABLE google_oauth_states (
  id TEXT PRIMARY KEY,
  verifier TEXT NOT NULL,
  nonce TEXT NOT NULL,
  destination TEXT NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX google_oauth_states_expires ON google_oauth_states(expires);
--> statement-breakpoint
CREATE TABLE google_sessions (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX google_sessions_expires ON google_sessions(expires);
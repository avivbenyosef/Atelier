package organization

// Keep Atelier identities separate from the existing organization catalog.
// Versions are append-only; their primary key supports both history and pinning.
const agentRegistrySchema = `
CREATE TABLE IF NOT EXISTS atelier_agents (
	org         TEXT NOT NULL,
	id          TEXT NOT NULL,
	template    TEXT NOT NULL,
	PRIMARY KEY (org, id),
	UNIQUE (org, template)
) STRICT;

-- Keep former roots out of ordinary chat and reference discovery. No
-- conversation, session or memory is moved when replacing a template.
CREATE TABLE IF NOT EXISTS atelier_retired_templates (
	org TEXT NOT NULL,
	template TEXT NOT NULL,
	agent_id TEXT NOT NULL,
	PRIMARY KEY (org, template),
	FOREIGN KEY (org, agent_id) REFERENCES atelier_agents (org, id)
) STRICT;

CREATE TABLE IF NOT EXISTS atelier_agent_versions (
	org          TEXT NOT NULL,
	agent_id     TEXT NOT NULL,
	version      INTEGER NOT NULL CHECK (version > 0),
	name         TEXT NOT NULL,
	role         TEXT NOT NULL,
	instructions TEXT NOT NULL,
	approved_by  TEXT NOT NULL,
	approved_at  TEXT NOT NULL,
	PRIMARY KEY (org, agent_id, version),
	FOREIGN KEY (org, agent_id) REFERENCES atelier_agents (org, id)
) STRICT;

CREATE TABLE IF NOT EXISTS atelier_agent_sessions (
	created_seq INTEGER PRIMARY KEY,
	org         TEXT NOT NULL,
	thread_id   TEXT NOT NULL,
	agent_id    TEXT NOT NULL,
	version     INTEGER NOT NULL,
	title       TEXT NOT NULL,
	UNIQUE (org, thread_id),
	FOREIGN KEY (org, agent_id, version) REFERENCES atelier_agent_versions (org, agent_id, version)
) STRICT;

CREATE INDEX IF NOT EXISTS atelier_agent_sessions_org_created
	ON atelier_agent_sessions (org, created_seq);
`

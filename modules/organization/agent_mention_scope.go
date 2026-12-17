package organization

import "context"

// ForeignThreadBindings keeps workspace-local Delta discovery from treating a
// template or session registered in another Atelier organization as an
// ordinary thread. Return only IDs to the server, never foreign profile data.
func (r *AgentRegistry) ForeignThreadBindings(ctx context.Context, org string) (map[string]bool, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT template FROM atelier_agents WHERE org <> ?
		UNION
		SELECT thread_id FROM atelier_agent_sessions WHERE org <> ?`, org, org)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := make(map[string]bool)
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids[id] = true
	}
	return ids, rows.Err()
}

package initiatives

import "go.laravel.com/inertia"

// The `errors` prop is deliberately omitted from every props map below: the
// Inertia middleware shares it from the session's flashed field errors, and
// a page prop of that name would hide them. TS types still declare it.

func homeProps(p HomePageProps) inertia.Props {
	return inertia.Props{
		"attention": p.Attention, "needsMe": p.NeedsMe,
		"inProgress": p.InProgress, "delivered": p.Delivered, "delta": p.Delta,
	}
}

func initiativeProps(p InitiativePageProps) inertia.Props {
	return inertia.Props{
		"initiative": p.Initiative, "services": p.Services, "squad": p.Squad,
		"decisions": p.Decisions, "threadChoices": p.ThreadChoices, "delta": p.Delta,
	}
}

func createProps(p InitiativeCreatePageProps) inertia.Props {
	return inertia.Props{
		"agents": p.Agents, "services": p.Services, "threadChoices": p.ThreadChoices,
		"roles": p.Roles, "delta": p.Delta, "projects": p.Projects,
	}
}

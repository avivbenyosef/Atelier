package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"engineering.local/modules/delta"
)

// Delta's desktop models tool exposes the personal catalog. The CLI's
// factory models command lists service-account models, not this catalog.
type modelChoice struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Provider string `json:"provider"`
}

func parseModels(input io.Reader, previous []modelChoice) ([]modelChoice, error) {
	var catalog struct {
		Agents []struct {
			Agent     string `json:"agent"`
			AgentName string `json:"agent_name"`
			Model     string `json:"model"`
			Name      string `json:"name"`
		}
		Providers []struct {
			ID            string `json:"provider_id"`
			Name          string `json:"provider_name"`
			Authenticated bool
			Status        string
			Models        []struct {
				ID   string `json:"model_id"`
				Name string `json:"model_name"`
			}
		}
		Hidden []struct {
			Provider string `json:"provider_id"`
			Model    string `json:"model_id"`
		} `json:"hidden_models"`
	}
	if err := json.NewDecoder(input).Decode(&catalog); err != nil {
		return nil, err
	}
	if catalog.Providers == nil && catalog.Agents == nil {
		return nil, errors.New("expected Delta providers or external agents")
	}
	exclude := make(map[string]bool)
	for _, hidden := range catalog.Hidden {
		exclude[hidden.Provider+"/"+hidden.Model] = true
	}
	choices := []modelChoice{}
	// External agents use a separate namespace that cannot be passed to
	// thread create --model, which expects a native provider/model ID.
	for _, entry := range catalog.Agents {
		if entry.Agent == "" || entry.AgentName == "" || entry.Model == "" || entry.Name == "" {
			return nil, errors.New("missing external agent or model details")
		}
		id := "agent:" + entry.Agent + "/" + entry.Model
		if !exclude[id] {
			choices = append(choices, modelChoice{id, entry.Name, entry.AgentName})
			exclude[id] = true
		}
	}
	for _, provider := range catalog.Providers {
		if !provider.Authenticated {
			continue
		}
		if provider.Status != "ready" || provider.ID == "" || provider.Models == nil {
			return nil, errors.New("incomplete Delta catalog; retry when providers are ready")
		}
		for _, model := range provider.Models {
			id := provider.ID + "/" + model.ID
			if model.ID == "" || model.Name == "" {
				return nil, errors.New("missing model ID or name")
			}
			if !exclude[id] {
				choices = append(choices, modelChoice{id, model.Name, provider.Name})
				exclude[id] = true
			}
		}
	}
	// Independent tools supply these catalogs. An omitted list leaves
	// that catalog unchanged; an explicit empty list clears it.
	for _, old := range previous {
		external := strings.HasPrefix(old.ID, "agent:")
		if (external && catalog.Agents == nil) || (!external && catalog.Providers == nil) {
			choices = append(choices, old)
		}
	}
	return choices, nil
}

const catalogDir = ".atelier-models"

func importModels(input io.Reader) error {
	scope, err := delta.WorkspaceKey(context.Background())
	if err != nil {
		return errors.New("sign in and select a Delta organization before importing")
	}
	choices, err := parseModels(input, workspaceModels(scope))
	if err != nil {
		return err
	}
	if err := os.MkdirAll(catalogDir, 0700); err != nil {
		return err
	}
	data, err := json.Marshal(choices)
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(catalogDir, scope+".json"), data, 0600); err != nil {
		return err
	}
	fmt.Printf("Imported %d Delta models. Refresh Atelier to see them.\n", len(choices))
	return nil
}

func workspaceModels(scope string) []modelChoice {
	var choices []modelChoice
	data, err := os.ReadFile(filepath.Join(catalogDir, scope+".json"))
	if err != nil || json.Unmarshal(data, &choices) != nil {
		return nil // Default and manual entry still work without a snapshot.
	}
	return choices
}

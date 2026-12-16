package organization

import (
	"crypto/rand"
	"encoding/hex"

	c "engineering.local/packages/contracts"
)

// NewID returns an opaque, collision-resistant ID such as "agt_9f2c…". The
// initiatives store reuses it so every record shares one ID format.
func NewID(prefix string) c.ID {
	var b [10]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic("organization: crypto/rand unavailable: " + err.Error())
	}
	return c.ID(prefix + "_" + hex.EncodeToString(b[:]))
}

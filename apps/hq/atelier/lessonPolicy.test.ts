import { describe, expect, it } from "vitest"
import { act, conversation, historyFor, newLab, type Scene } from "./lessonPolicy"

const dm: Scene = { viewer: "you", agent: "dex", room: false }
const squad: Scene = { ...dm, room: true }
const vera: Scene = { ...dm, agent: "vera" }
const angel: Scene = { ...dm, viewer: "angel" }
const note = { type: "teach", text: "Synthetic lesson", skip: false } as const

describe("offline agent lab", () => {
  it("carries a DM lesson into a fresh chat with the same person only", () => {
    const lab = act(act(newLab(), dm, note), dm, { type: "fresh" })
    expect(conversation(lab, dm)).toEqual([])
    expect(conversation(act(lab, dm, { type: "recall" }), dm).at(-1)?.text).toContain(note.text)
    for (const scene of [squad, angel, vera, { ...vera, viewer: "angel" as const }]) {
      expect(historyFor(lab, scene)).toEqual([])
      expect(act(lab, scene, { type: "undo", id: 1 })).toBe(lab)
      for (const type of ["consult", "recall"] as const) {
        const answer = (state: typeof lab) => conversation(act(state, scene, { type }), scene).at(-1)
        expect(answer(lab)).toEqual(answer(newLab()))
      }
    }
  })

  it("allows consultation without transferring notes or skills", () => {
    const lab = act(newLab(), squad, note)
    const result = act(lab, vera, { type: "consult" })
    expect(conversation(result, vera).at(-1)).toMatchObject({ from: "dex", text: expect.stringContaining(note.text) })
    expect(historyFor(result, vera)).toEqual([])
    expect(result.queryPlans.vera).toBe(false)
    const granted = act(result, vera, { type: "toggleSkill" })
    expect(granted.queryPlans.vera).toBe(true)
    expect(act(granted, vera, { type: "toggleSkill" }).queryPlans).toEqual({ dex: true, vera: false })
  })

  it("keeps opt-outs out of history and undo out of future recall", () => {
    const skipped = act(newLab(), dm, { ...note, skip: true })
    expect(historyFor(skipped, dm)).toEqual([])
    const lab = act(newLab(), squad, note)
    expect(act(lab, angel, { type: "undo", id: 1 })).toBe(lab)
    const undone = act(lab, squad, { type: "undo", id: 1 })
    expect(historyFor(undone, squad)[0].undone).toBe(true)
    expect(conversation(undone, squad)).toEqual(conversation(lab, squad))
    expect(conversation(act(undone, angel, { type: "recall" }), angel).at(-1)?.text).not.toContain(note.text)
  })
})

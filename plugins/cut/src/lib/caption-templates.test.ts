import { test } from "node:test";
import assert from "node:assert/strict";
import { readVtt, writeVtt } from "@openfilm/film/page";
import { groupOf, replaceGroup, templates } from "./caption-group-edit.ts";
import { captionTemplates, templateDraft } from "./caption-templates.ts";

function sheet(text: string) {
  return readVtt(
    "WEBVTT\n\na\n00:00:00.000 --> 00:00:02.600\n" +
      text +
      "\n\nb\n00:00:03.000 --> 00:00:04.000\n其他字幕\n"
  );
}
test("all 27 gallery samples resolve and round-trip as independent cue snapshots", () => {
  assert.equal(new Set(captionTemplates.map((t) => t.id)).size, 27);
  for (const preset of Object.keys(templates)) {
    const styles = new Set<string>();
    for (const t of captionTemplates.filter((t) => t.preset === preset)) {
      const draft = templateDraft(t)!;
      styles.add(JSON.stringify(draft.group.elements));
      const v = sheet(t.sample.join(""));
      const before = writeVtt(v);
      const cue = v.cues[0]!;
      const group = templateDraft(t, cue)!.group;
      const result = readVtt(writeVtt(replaceGroup(v, cue, group)));
      assert.deepEqual(groupOf(result, result.cues[0]!), group);
      assert.deepEqual(result.cues, v.cues);
      assert.equal(writeVtt(v), before);
      assert.equal(
        writeVtt(replaceGroup(result, result.cues[0]!, null)),
        before
      );
    }
    assert.equal(styles.size, 3, preset);
  }
});
test("model number honors word timestamps and refuses modified text", () => {
  const t = captionTemplates[0]!;
  const cue = sheet("新款的<00:00:01.040>2204<00:00:01.600>-6W").cues[0]!;
  assert.deepEqual(
    templateDraft(t, cue)!.group.elements.map((e) => e.offset),
    [0, 1.04, 1.6]
  );
  assert.equal(
    templateDraft(t, cue, undefined, ["新款的", "2205", "-6W"]),
    null
  );
  const plain = sheet("新款的2204-6W").cues[0]!;
  const g = templateDraft(t, plain)!.group;
  assert.equal(g.motion, "up");
  assert.ok(g.elements.every((e) => e.motion === "none"));
});
test("restyling preserves hand timing, placement, prior comparison and second-line focus", () => {
  const t = captionTemplates.find((t) => t.preset === "title_subtitle")!;
  const c = sheet("选的是一个单宽胎").cues[0]!;
  const g = templateDraft(t, c, undefined, ["选的是一个", "单宽胎"])!.group;
  g.x = 36;
  g.elements[1]!.offset = 1.1;
  g.elements[1]!.size = 130;
  g.recall = { index: 1, text: "双胎" };
  const next = templateDraft(t, c, g)!.group;
  assert.equal(next.x, 36);
  assert.equal(next.elements[1]!.offset, 1.1);
  assert.ok(next.elements[1]!.size > next.elements[0]!.size);
  assert.deepEqual(next.recall, g.recall);
});

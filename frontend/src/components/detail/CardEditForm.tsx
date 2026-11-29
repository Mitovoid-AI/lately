import { useRef, useState } from "react";
import { Text, View } from "react-native";

import { CATEGORIES, type Category, type SaveDetail } from "../../api/contract";
import { Button } from "../Button";
import { Chip } from "../Chip";
import { TextField } from "../TextField";

/**
 * Edit title & category: the person's own title and category for this card. Only they see them
 * (the card stays as it is for anyone else who saved the reel), and search uses them. The title
 * starts as the card's; emptying it brings the card's own title back. Save stays off until
 * something changed. A failure is said under the form, like the stack name form.
 */
export function CardEditForm({
  card,
  onSave,
}: {
  card: Pick<SaveDetail, "title" | "category">;
  /** Sends only what changed; resolves once the server has it. */
  onSave: (edit: { title?: string; category?: Category }) => Promise<void>;
}) {
  const [title, setTitle] = useState(card.title ?? "");
  const [category, setCategory] = useState<Category | null>(card.category);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);
  const titleChanged = title.trim() !== (card.title ?? "");
  const categoryChanged = category !== card.category;

  async function save() {
    if (inFlight.current || !(titleChanged || categoryChanged)) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await onSave({
        ...(titleChanged ? { title: title.trim() } : {}),
        ...(categoryChanged && category ? { category } : {}),
      });
    } catch {
      setFailed(true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <Text accessibilityRole="header" className="font-display text-display-md text-ink">
        Edit title & category
      </Text>
      <Text className="mt-1 font-sans text-meta text-ink-2">Only you see these changes.</Text>
      <TextField
        value={title}
        onChangeText={(t) => {
          setTitle(t);
          if (failed) setFailed(false);
        }}
        placeholder="Title"
        accessibilityLabel="Title"
        maxLength={200}
        onSubmitEditing={save}
        className="mt-4"
      />
      <Text className="mt-2 font-sans text-meta text-ink-2">Leave it empty to use Lately&apos;s title.</Text>
      <Text className="mt-5 font-sans-semibold text-body text-ink">Category</Text>
      <View accessibilityRole="radiogroup" className="mt-2 flex-row flex-wrap gap-2">
        {CATEGORIES.map((c) => (
          <Chip
            key={c}
            label={c}
            category={c}
            active={category === c}
            haptic="selection"
            onPress={() => {
              setCategory(c);
              if (failed) setFailed(false);
            }}
          />
        ))}
      </View>
      {failed ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" className="mt-3 font-sans text-meta text-danger">
          Couldn&apos;t save your changes. Try again.
        </Text>
      ) : null}
      <Button title="Save" onPress={save} disabled={!(titleChanged || categoryChanged)} loading={busy} className="mt-5" />
    </>
  );
}

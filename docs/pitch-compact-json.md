# Compact slides

How an agent writes a Pitch slide (44.3): its kind and what it says. The layout,
the ids, the styles and the steps are made from it.

```json
{ "kind": "list", "title": "What changed", "items": ["**Two** berths", "Rail at 38%"], "build": "steps", "notes": "Start with rail" }
```

A slide like this is about a tenth of the deck JSON it becomes.

| Kind | Fields beside `title`, `notes`, `build` |
| --- | --- |
| `cover` | `subtitle` |
| `text` | `text`, `picture` |
| `list` | `items`, `numbered`, `picture` |
| `metrics` | `metrics` [{`label`, `value`, `context`, `source`}], `caption` |
| `chart` | `chart` {`type`, `categories`, `series` [{`name`, `values`}]}, `caption` |
| `table` | `rows` (the first is the header), `caption` |
| `quote` | `text`, `by` |
| `picture` | `picture` {`id`, `alt`}, `caption` |
| `map` | `map` {`markers`, `stops`, `style`, `alt`}, `caption` |

Text takes `**bold**`, `*italic*` and `text`. `build` is `none`, `steps`
(one part per click) or `cascade` (one after another by itself).

## Where the code is

- `lib/pitch/compact.ts`: the fields, their limits, and refusals that name the
  field and what goes there.
- `lib/pitch/compactLayout.ts`: from a slide to a scene and back.
- `lib/pitch/compactDeck.ts`: a whole deck, its outline, and single elements.
- `lib/pitch/textFit.ts`: an estimate of how much room text takes, since the
  server has no font to measure.

These, and the modules of the deck they use, import by relative path with `.js`,
because Vercel functions load them.

## Reading back

Each part made here has a `role` (`title`, `item2`…) and the scene records its
kind and build in `made`. A slide made by hand, or one that lost what its kind
needs, reads as `free`: its elements by id, with their words where they have any.

## Changing a slide

The slide is compiled as it was and as it will be, and only the differences are
written. A title moved or coloured by hand stays that way when its words change,
and an element somebody added is left alone. If the steps were changed by hand,
the build is not remade, and the answer says so.

## Warnings

A slide is always made. Warnings say when text does not fit at the smallest size,
when a picture has no alternative text, and when a picture is not in the deck.
The overflow check is an estimate and leans to the wide side.

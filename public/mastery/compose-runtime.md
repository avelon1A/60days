## The three layers

Compose is three layers that work together:

- **Compiler plugin:** runs at build time and rewrites every `@Composable` function.
- **Runtime:** the Composer, the slot table, snapshot state and the Recomposer. It remembers what your UI looked like and decides what to re-run.
- **Compose UI:** the tree of `LayoutNode`s that is measured, placed and drawn.

The runtime knows nothing about Android views or pixels. It manages a tree of *anything*, which is why the same runtime also powers Compose for desktop, web and other trees.

## What the compiler adds

You write this:

```kotlin
@Composable
fun Greeting(name: String) {
    Text("Hello $name")
}
```

The compiler plugin emits something close to this (simplified):

```kotlin
fun Greeting(name: String, $composer: Composer, $changed: Int) {
    $composer.startRestartGroup(key)
    if ($changed says name changed || !$composer.skipping) {
        Text("Hello $name", $composer, 0)
    } else {
        $composer.skipToGroupEnd()
    }
    $composer.endRestartGroup()?.updateScope { c, _ ->
        Greeting(name, c, $changed or 1)
    }
}
```

- `$composer` is the runtime, handed down to every composable call.
- `$changed` packs a few bits per parameter: same, different, unknown, or static. The caller already knows some of this, so the callee can often skip without comparing.
- The **restart group** is the unit Compose can re-run on its own. `updateScope` stores a lambda that calls this function again with the same arguments.

> **Interview:** "Why can't you call a composable from a normal function?" Because it needs the hidden `$composer` parameter, which only another composable can pass.

## The slot table

As your code runs, the Composer writes into the **slot table**: flat arrays filled in the order your code runs.

- A **group** is written for each composable call. It stores a key, its size and where its slots start.
- **Slots** hold values: what you `remember`, plus data the runtime needs.
- Nesting is stored as group sizes, not as a tree of objects. "Column group, size 3" means the next three groups are its children.

On recomposition, the Composer walks the same table again and compares as it goes.

## The gap

The slot table keeps a **gap** of free cells, like a text editor's buffer. To insert a group (an `if` that just became true, a new list item), Compose moves the gap to that spot and writes into it.

Moving the gap costs the cells it passes over. Changing a value in place is cheap. Changing *structure* (adding, removing or moving groups) costs more.

## Remember is positional

`remember { mutableStateOf(0) }` has no name. It is found by its **position** in the slot table.

- First composition: the slot is empty, so the lambda runs and the result is stored.
- Recomposition: Compose reaches the same position and reads the value back. The lambda does not run.

This is why you can't call composables conditionally in a way that shifts positions without consequences. In lists, a row's state belongs to its *position* unless you give it an identity:

```kotlin
LazyColumn {
    items(users, key = { it.id }) { user -> UserRow(user) }
}
// Outside lazy lists: key(user.id) { UserRow(user) }
```

With a key, the state moves with the item when the list is reordered or an item is inserted above it.

## Snapshot state

`mutableStateOf` creates a **snapshot state object**.

1. **Read.** While a composable runs, every state it reads is recorded against its restart scope (`RecomposeScope`).
2. **Write.** A click sets the new value inside the current snapshot.
3. **Apply.** When the change is applied, the Recomposer is told which states changed and marks every scope that read them as **invalid**.

Nothing is redrawn at this moment. The invalid scope waits for the next frame.

> **Note:** Reads in later phases are tracked separately. Reading state inside `Modifier.offset { }` or `drawBehind { }` invalidates only layout or draw, not composition. That's why deferring reads is a performance tip.

## The Recomposer

The **Recomposer** waits for the next frame (on Android, the frame clock is driven by `Choreographer`). Then it re-runs **only the invalid scopes**.

Inside a re-run, each child call is checked:

- Inputs equal and stable: the child is **skipped** (`skipToGroupEnd`).
- Inputs changed: the child runs.

Since Kotlin 2.0.20, *strong skipping* is on by default: composables with unstable parameters can also be skipped, compared by instance (`===`), and lambdas are remembered automatically.

## The Applier

Composition does not touch the UI directly. It **records changes** (insert this node, update that text, move these, remove those).

The **Applier** then applies the changes to the tree. For Compose UI that is the `UiApplier`, and the nodes are `LayoutNode`s.

After that, the three phases run in order:

1. **Composition:** what to show.
2. **Layout:** measure and place each node.
3. **Draw:** paint the pixels.

## The whole loop

One loop to remember:

**state write → invalid scope → recompose on the next frame → apply changes to the tree → layout → draw**

- **Rewritten:** every `@Composable` gets `$composer`, `$changed` and a restart group.
- **Positional:** the slot table keeps groups and remembered values in call order.
- **Targeted:** a write invalidates only its readers, and the next frame re-runs only them.

## Interview questions

**Q: What does the Compose compiler plugin do to a composable function?**
It adds a `Composer` parameter and `$changed` bit flags, wraps the body in a restart group, and adds skip logic and an `updateScope` lambda so the function can be re-run on its own.

**Q: What is the slot table?**
Flat arrays where the Composer stores groups (key, size, slot start) and slot values in call order. Recomposition walks it again and compares.

**Q: Why does `remember` lose state when list items move without a key?**
`remember` is found by position. If items shift, each position now belongs to a different item. A key gives each item its own identity, so its groups and state move with it.

**Q: What happens between `count++` and the screen changing?**
The write lands in the snapshot. On apply, the Recomposer marks the scopes that read `count` as invalid. On the next frame it re-runs them, skips unchanged children, records changes, the Applier updates the `LayoutNode`s, then layout and draw run.

**Q: Why is changing structure more expensive than changing a value?**
Inserting or removing groups means moving the gap in the slot table and creating or disposing nodes. Updating a value just changes a slot and one node.

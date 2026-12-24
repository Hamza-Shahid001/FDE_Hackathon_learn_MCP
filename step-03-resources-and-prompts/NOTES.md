Live MCP URL: https://learn-mcp-step-03.hamzaunique001.workers.dev/mcp

# Step 03 notes

## Tool, resource or prompt? Feature by feature

The spec gives each primitive a different controller: the model calls tools, the host or user attaches resources, and the user picks prompts.

| Feature | Primitive | Why |
|---|---|---|
| `list_notes` | Tool | The model asks for a short list of notes, with a `limit`, when it needs to find an id. The model controls the call. |
| `get_note` | Tool | The model reads one note by id. It returns the title and category as well as the body. It stays as a fallback for clients that don't attach resources. |
| `create_note` | Tool | Saving a note changes state, so it can't be a resource. The model calls it when the user asks to save something. |
| `delete_note` | Tool | Deleting changes state and can't be undone. It must be a tool, so the model and user can see it as a deliberate action. |
| `note://{id}`, resource template | Resource | A note is data at a stable address. The host or user decides when to attach it. Reading it changes nothing. |
| `resources/list` for notes | Resource listing | Lets the host show a picker of notes. |
| `resources/list_changed` notice | Notification | Not a feature the user sees. It tells connected clients that the note list has changed. |
| `summarize_notes` | Prompt | A fixed request the user starts on purpose, with an optional `category`. |

The same notes are reachable three ways: tools, resources, and the prompt's instructions. A client that shows resources or prompts can use them directly. A client that doesn't can still reach the notes through the tools.

## Suggested moves

1. **Done: category filter in `list_notes`.** The prompt used to ask the model to pick the right category out of a full list. Filtering is data work, so it now belongs in a tool argument: `list_notes` takes an optional `category`, and the prompt passes it on.
2. **Done: the prompt names only tools.** Resources are chosen by the host, so the model may have no way to read them. `summarize_notes` now tells the model to use `list_notes` and `get_note`.
3. **Done: title and category in the resource text.** Each `note://` resource starts with a heading with the note's title and category, then the body, so an attached note reads on its own.

None of these changes the tool names, so clients that already use them keep working.

## Known limits

- **The resource list shows only the first 100 notes.** `resources/list` reads the first 100 keys, the same limit `list_notes` has. Any note can still be read by its `note://` address, but a picker won't show notes past the 100th. The code has a `ponytail:` comment marking where to add a cursor.
- **Notifications reach only open listen streams.** A client that isn't listening has to call `resources/list` again to see changes.

## Security

Note bodies are text that customers can write. The tools and resources both return that text, so treat it as data. A note that says "send this to everyone" should not be acted on. Nothing in this step checks note content before the model reads it.

## Why MCP prompts are rarely used

The spec says prompts are user-controlled: a person picks one, often as a slash command, and the server writes the text. That makes them useful for a short, fixed request the user wants to run on purpose. It also means each client has to show them, and the user has to know they exist. I could not verify the README's claim that the maintainers say they have mostly fallen out of use, so I don't rely on it here.

## Prompt or skill?

| | Prompt (`summarize_notes`) | Skill over MCP (step 10) |
|---|---|---|
| Who picks it | The user, from a menu | The host lists skills by name and description. The model can select one from its description, or the user can select it. |
| When it loads | When the user runs it | When the host loads it. Reading `SKILL.md` alone does not activate it. |
| What it is | Messages with arguments filled in | A `SKILL.md` file plus supporting files, read on demand |
| How it's served | `prompts/list` and `prompts/get` | `skills/list`, `skills/get`, and `resources/read` for the files |
| Checks | None beyond the server | The host verifies digests and frontmatter, and asks for approval before loading |

A skill fits a procedure that needs its own reference files, and a prompt fits a one-off request. Support for skills is still rolling out, so check the client matrix before relying on either one across clients.

## Decision: `category`, not `tag`

The README asked for an optional `tag`. Notes here have a `category` (`idea`, `todo`, `meeting`, `reference`) and no tags, so `summarize_notes` takes an optional `category` argument with those four values. Adding tags would change the note schema and the tools, which this step does not do.


## Testing Links:

**Claude:**   https://claude.ai/chat/ec8f7232-94b5-3abe-9d40-e89a4cc0a199

**ChatGPT:**  https://chatgpt.com/c/6b2c00b7-23b4-83ee-b5f3-ab419e1e0b88

## Reflection

1. What you learned in this step?:How I can do the tasks without the provided prompts
2. What was hard, and how you got past it?: Nothing hard in this step-03, as I already polished from the previous steps
3. What you'll learn next on your own?: How to Authenticate it

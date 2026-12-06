# Bad vs good tool design (notes tools)

The bad version lives in `src/bad-tool.example.ts` and is never registered. The good version is `create_note` in `src/index.ts`.

| | Bad (`do_it`) | Good (`create_note`) |
| --- | --- | --- |
| Name | Vague: the model cannot tell what it does | Verb plus object: it says what it does |
| Description | None, so the model has nothing to choose with | Says when to use it and what it returns |
| Input schema | `data: any`, so anything gets through | `content`: required string, 1 to 2000 characters |
| Output | One JSON string inside text | Text summary plus `structuredContent` with a schema |
| Annotations | None, so the host cannot tell it writes data | `readOnlyHint: false`, `destructiveHint: false` |
| Errors | Throws or returns whatever happens | `isError: true` with a message that says what to do next |

The model never reads the code, only the name, description and schema. With the bad tool it has to guess, so it picks the wrong tool or passes the wrong arguments. With the good tools every choice is spelled out, so it calls the right tool and recovers when something goes wrong.
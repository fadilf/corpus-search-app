# AI providers

The agent needs a model that can call tools and streams its answers. Set these in `.env`, restart, and run `corpus doctor`, which tries exactly that.

| `LLM_PROVIDER` | For | Also set |
|---|---|---|
| `openrouter` (default) | One key for models of many companies | `LLM_API_KEY`; `AGENT_MODEL` if you don't want the default |
| `openai` | An OpenAI key | `LLM_API_KEY`, `AGENT_MODEL` |
| `gemini` | A Google Gemini API key | `LLM_API_KEY`, `AGENT_MODEL` |
| `ollama` | Models on your own machine: text never leaves it | `AGENT_MODEL`; `LLM_BASE_URL` if it runs elsewhere |
| `custom` | Any other OpenAI-compatible endpoint | `LLM_BASE_URL`, `AGENT_MODEL`; `LLM_API_KEY` if it wants one |
| `none` | No agent: people can only search | |

- `SUBAGENT_MODEL` is used for the parts of large questions that the agent hands off. A cheaper model there saves money.
- `AGENT_VISION=1` lets the agent look at page images, for garbled text and photos. It is on by default with OpenRouter and off elsewhere, because many endpoints reject images in tool results. `corpus doctor` tells you whether your model could use it.

## Proxies and gateways

Use `custom` for a gateway that adds its own keys, budgets or logs. The app calls `LLM_BASE_URL` + `/chat/completions`.

- **LiteLLM** also reaches services with a different interface, such as Anthropic, Amazon Bedrock, Vertex AI and Azure: `LLM_BASE_URL=http://litellm:4000/v1`, with `LLM_API_KEY` a LiteLLM key.
- **vLLM, Groq, Together** and others offer such an endpoint themselves; look for "OpenAI-compatible" in their documentation.

An endpoint that calls itself compatible may still not handle streamed tool calls. That is the first thing to check if the agent fails.

## Ollama

- From inside Docker, an Ollama on the same machine is at `LLM_BASE_URL=http://host.docker.internal:11434/v1`. It must listen on more than localhost (`OLLAMA_HOST=0.0.0.0`), and then your firewall should keep others out: Ollama has no password.
- **Raise the context length.** Ollama's [default](https://docs.ollama.com/context-length) can be as small as 4,000 tokens, depending on the graphics card, and it drops the start of anything longer without an error. The agent's instructions and one page of results can fill that. Start Ollama with `OLLAMA_CONTEXT_LENGTH=32768` or more.
- Small models often call tools badly. Try your real questions before you offer it to others.

## Cost

One question can mean dozens of model calls, each sending the conversation so far. The app limits the number of questions, not their cost ([users.md](users.md)), so set a spending limit with the provider too.

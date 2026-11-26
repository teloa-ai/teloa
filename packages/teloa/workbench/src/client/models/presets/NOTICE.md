# Agent presets

The workbench includes the settings cards, guides, new-conversation picker, session label and plugin menu item from DeepSeek Harness 0.2.1-rc.2. The display names come from the preset registry. The tag, pill and segmented tabs used by the guides are included under the workbench conversation primitives. These sources share the [upstream MIT license](LICENSE).

The migration uses the pinned [client components](https://github.com/deepseek-ai/deepseek-harness/tree/687f282e8625c6b8d11ff58211a90524be2e4317/packages/client/ui-agent-preset/src/client), [registry display logic](https://github.com/deepseek-ai/deepseek-harness/blob/687f282e8625c6b8d11ff58211a90524be2e4317/packages/preset/agent-preset-registry/src/display.ts) and [UI primitives](https://github.com/deepseek-ai/deepseek-harness/tree/687f282e8625c6b8d11ff58211a90524be2e4317/packages/client/ui-primitives). Teloa supplies the roster, origin, locale and actions through React props.

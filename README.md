# OtterCo Compute engineering tools

This package captures local review snapshot a8151f55, built from revision 06254edd13b897ad57f9c9c3cf9091db923b2fe8 and the latest review changes. It includes all five updated tools, the shared tools index, selected source, and the runnable catalog freshness check.

## Open the preview

1. Extract the ZIP. Open a terminal in the extracted folder beside start-review.mjs.
2. With Node.js 18 or later, run **node start-review.mjs**. The launcher uses built-in modules and requires no package installation.
3. Open [the tools index](http://127.0.0.1:4173/tools). Use **All tools** in the header to return to the index. **Guide** opens each tool’s methods and sources.

If port 4173 is busy, run **node start-review.mjs 4174** and open the address shown in the terminal. Press Ctrl+C to stop the preview.

## Run the freshness check

Open a terminal in the extracted folder beside start-review.mjs. Use Node.js 24 or later for this command.

    node source/scripts/compute-tool-launch-check.mjs

The check reads the public prices, early-access terms, and Xcode runner inventories in this ZIP. It uses the current UTC date unless you pass an explicit date. The check returns exit status 1 if a price is due for review, a source has expired, or the included terms differ from the reviewed snapshot. No package installation is required.

Use an explicit date to reproduce the check as of the captured review date.

    node source/scripts/compute-tool-launch-check.mjs --as-of 2026-11-29

The included tests cover freshness boundaries and agreement across the five offer snapshots.

    node --test source/scripts/compute-tool-launch-check.test.mjs

## Inspect the model catalog

Run the included tests offline with Node.js 24 or later.

    node --test source/scripts/compute-llm-memory-catalog.test.mjs

The optional drift checker requests public model metadata and runtime source from Hugging Face and GitHub. It does not download model weights.

    node source/scripts/compute-llm-memory-catalog-drift.mjs


## Try the tools

| Tool | Start here |
| --- | --- |
| Mac Buy-or-Rent Planner | Choose **Try an example** to see the six-month cost trade-off and the resale break-even. Try adding a real quote to see sample provenance beside the result and **Remove sample options**. Published estimates show when to confirm delivery and setup. |
| Xcode Environment Resolver | Use **Check my Mac** for a local setup. In the **Simulator test** example, compare the Build and Simulator statuses. The verdict shows the selected runner's release date and links its separate inventory check date beside **Copy verification workflow**. **Guide** includes two dated runner checks. |
| Mac LLM Memory Planner | Choose **Try an example** to load the reviewed Llama 3.3 70B Instruct 4-bit MLX preset. Select **Use this context** at 65,536 tokens, then **Compare Mac costs** to open Buy-or-Rent with an editable 61 GB minimum. A 64 GB Mac still meets that memory requirement. Open **Why 61 GB?** for the model, cache, and reserve breakdown. **Try 96 GB** shows the estimate at 131,072 tokens. The estimate card distinguishes modeled memory from a measured whole-run peak. |
| Xcode Build Timing Diff | Choose **Try an example** to see the operations that changed and **Copy Markdown for PR**. **Operation details** retains unchanged operations and precise timings. **Add elapsed times** opens the measurement fields. |
| Mac LLM Benchmark Comparator | Choose **Try an example** to compare throughput, observed ranges, and repeat measurements on one scale. Use **Run settings and checks** to inspect the conditions or **Copy comparison for an issue** to share the result. |

The worksheets process entries in your browser. **Try an example** is available on a blank worksheet. **Clear sample** restores the blank worksheet, and **Reset** clears your entries. An invalid replacement in either comparison tool preserves the previous result and the editable draft.

**Export** appears with results and groups secondary formats and share previews. Each preview shows what the link carries. Share links produced here use the local preview address. Custom model settings support opt-in local downloads.

Dated examples remain available for review as current inventories and prices age.

## Package contents

- **start-review.mjs** serves the preview on your computer's loopback interface.
- **preview/** contains the six rendered pages and their browser assets. Storefront and privacy navigation opens local review pages with optional links to the public site.
- **source/** contains the five implementations, the tools index, and selected supporting code, including the shared price guard and launch check. Source uses LF line endings. Run the preview with the included launcher.
- **licenses/** contains license notices for the bundled browser dependencies.

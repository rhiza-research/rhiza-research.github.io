// Notion pages published to the web, and every subpage under them, rendered for notion.njk at
// /<page title>/<subpage title>/. To publish a page, publish it to the web in Notion and add its link here.
const roots = [
	"https://app.notion.com/p/rhizaresearch/Weather-Skills-Training-405e7f0ce21f81b29cbff278f141fe50",
];

const fs = require("node:fs/promises");
const path = require("node:path");

const files = "_site/notion-files";
const slug = (s) =>
	s
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "") || "untitled";

module.exports = async () => {
	const { NotionAPI } = await import("notion-client");
	const { getBlockValue, getPageTitle, parsePageId } =
		await import("notion-utils");
	const { createElement } = await import("react");
	const { renderToStaticMarkup } = await import("react-dom/server");
	const { NotionRenderer } = await import("react-notion-x");
	const { Code } = await import("react-notion-x/third-party/code");

	const notion = new NotionAPI();
	const pages = [];
	const queue = roots.map((root) => ({ id: parsePageId(root), base: "/" }));
	for (const { id, base } of queue) {
		const recordMap = await notion.getPage(id);
		const url = `${base}${slug(getPageTitle(recordMap))}/`;
		pages.push({ id, url, recordMap });
		for (const block of Object.values(recordMap.block).map(getBlockValue)) {
			if (block?.type === "page" && block.parent_id === id)
				queue.push({ id: block.id, base: url });
			// Notion's signed video URLs expire within the hour, so videos are copied into the site.
			const source =
				block?.type === "video" && block.properties?.source?.[0]?.[0];
			if (source && recordMap.signed_urls[source]) {
				const name = block.id + path.extname(source);
				await fs.mkdir(files, { recursive: true });
				await fs.writeFile(
					`${files}/${name}`,
					Buffer.from(
						await (await fetch(recordMap.signed_urls[source])).arrayBuffer()
					)
				);
				recordMap.signed_urls[source] = `/notion-files/${name}`;
			}
		}
	}

	const urls = new Map(pages.map((p) => [p.id.replace(/-/g, ""), p.url]));
	const mapPageUrl = (id) =>
		urls.get(id.replace(/-/g, "")) ??
		`https://www.notion.so/${id.replace(/-/g, "")}`;
	return pages.map(({ url, recordMap }) => ({
		url,
		title: getPageTitle(recordMap),
		// Lazy images have no height until they load, which shifts the page after a jump to a heading.
		html: renderToStaticMarkup(
			createElement(NotionRenderer, {
				recordMap,
				fullPage: true,
				showTableOfContents: true,
				tableOfContentsTitle: null,
				mapPageUrl,
				components: { Code },
			})
		).replaceAll(' loading="lazy"', ""),
	}));
};

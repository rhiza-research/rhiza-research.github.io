// Every Notion page shared with the NOTION_TOKEN integration, and its subpages, rendered for notion.njk.
const fs = require("node:fs/promises");
const path = require("node:path");

const token = process.env.NOTION_TOKEN;
const files = "_site/notion-files";

async function api(route, body) {
	const res = await fetch(`https://api.notion.com/v1/${route}`, {
		method: body ? "POST" : "GET",
		headers: { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28", "Content-Type": "application/json" },
		body: body && JSON.stringify(body),
	});
	if (res.status === 429) {
		await new Promise((r) => setTimeout(r, 1000 * (res.headers.get("retry-after") || 1)));
		return api(route, body);
	}
	if (!res.ok) throw new Error(`Notion ${route}: ${res.status} ${await res.text()}`);
	return res.json();
}

async function all(route, body) {
	const results = [];
	let cursor;
	do {
		const page = body
			? await api(route, { ...body, start_cursor: cursor })
			: await api(cursor ? `${route}?start_cursor=${cursor}` : route);
		results.push(...page.results);
		cursor = page.next_cursor;
	} while (cursor);
	return results;
}

const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const plain = (rich = []) => rich.map((t) => t.plain_text).join("");
const slug = (s) =>
	s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") ||
	"untitled";

const text = (rich = []) =>
	rich
		.map(({ plain_text, href, annotations: a }) => {
			let s = esc(plain_text).replace(/\n/g, "<br>");
			if (a.code) s = `<code>${s}</code>`;
			if (a.bold) s = `<strong>${s}</strong>`;
			if (a.italic) s = `<em>${s}</em>`;
			if (a.strikethrough) s = `<s>${s}</s>`;
			return href ? `<a href="${esc(href)}">${s}</a>` : s;
		})
		.join("");

async function block(b, page, inner) {
	const v = b[b.type];
	const t = text(v.rich_text);
	switch (b.type) {
		case "paragraph":
			return `<p>${t}</p>${inner}`;
		case "heading_1":
		case "heading_2":
		case "heading_3": {
			const n = +b.type.at(-1) + 1;
			const id = slug(plain(v.rich_text));
			if (n < 4) page.headings.push({ id, title: plain(v.rich_text) });
			return `<h${n} id="${id}">${t}</h${n}>${inner}`;
		}
		case "bulleted_list_item":
		case "numbered_list_item":
			return `<li>${t}${inner}</li>`;
		case "to_do":
			return `<li><input type="checkbox" disabled${v.checked ? " checked" : ""}> ${t}${inner}</li>`;
		case "toggle":
			return `<details><summary>${t}</summary>${inner}</details>`;
		case "quote":
			return `<blockquote>${t}${inner}</blockquote>`;
		case "callout":
			return `<blockquote class="callout">${t ? `<p>${v.icon?.emoji ?? ""} ${t}</p>` : ""}${inner}</blockquote>`;
		case "code":
			return `<pre><code>${esc(plain(v.rich_text))}</code></pre>`;
		case "equation":
			return `<p><code>${esc(v.expression)}</code></p>`;
		case "divider":
			return "<hr>";
		case "table":
			return `<table>${v.has_column_header ? inner.replace(/^<tr>.*?<\/tr>/, (r) => r.replace(/td>/g, "th>")) : inner}</table>`;
		case "table_row":
			return `<tr>${v.cells.map((c) => `<td>${text(c)}</td>`).join("")}</tr>`;
		case "bookmark":
		case "embed":
		case "link_preview":
			return `<p><a href="${esc(v.url)}">${text(v.caption) || esc(v.url)}</a></p>`;
		case "image":
		case "video": {
			if (b.type === "video" && v.external) return `<p><a href="${esc(v.external.url)}">${text(v.caption) || esc(v.external.url)}</a></p>`;
			// Notion-hosted file URLs expire within the hour, so they are copied into the site.
			let src = v.external?.url ?? v.file.url;
			if (v.file) {
				const name = b.id + path.extname(new URL(src).pathname);
				await fs.mkdir(files, { recursive: true });
				await fs.writeFile(`${files}/${name}`, Buffer.from(await (await fetch(src)).arrayBuffer()));
				src = `/notion-files/${name}`;
			}
			const media = b.type === "video" ? `<video src="${esc(src)}" controls preload="metadata"></video>` : `<img src="${esc(src)}" alt="${esc(plain(v.caption))}">`;
			return `<figure>${media}${v.caption?.length ? `<figcaption>${text(v.caption)}</figcaption>` : ""}</figure>`;
		}
		case "child_page": {
			const child = { id: b.id, title: v.title, url: `${page.url}${slug(v.title)}/`, root: page.root, parent: { title: page.title, url: page.url } };
			page.children.push(child);
			return `<p><a href="${child.url}">${esc(v.title)}</a></p>`;
		}
		case "column_list":
		case "column":
		case "synced_block":
			return inner;
		default:
			return "";
	}
}

async function blocks(id, page) {
	let html = "";
	let list;
	for (const b of await all(`blocks/${id}/children`)) {
		const tag = { bulleted_list_item: "ul", to_do: "ul", numbered_list_item: "ol" }[b.type];
		if (tag !== list) html += (list ? `</${list}>` : "") + (tag ? `<${tag}>` : "");
		list = tag;
		html += await block(b, page, b.has_children && b.type !== "child_page" ? await blocks(b.id, page) : "");
	}
	return list ? `${html}</${list}>` : html;
}

module.exports = async () => {
	if (!token) return [];
	const shared = await all("search", { filter: { property: "object", value: "page" } });
	const ids = new Set(shared.map((p) => p.id));
	const pages = shared
		.filter((p) => !p.archived && !p.in_trash)
		.filter(({ parent }) => parent.type === "workspace" || (parent.type === "page_id" && !ids.has(parent.page_id)))
		.map((p) => {
			const title = plain(Object.values(p.properties).find((x) => x.type === "title").title);
			return { id: p.id, title, url: `/${slug(title)}/`, root: `/${slug(title)}/` };
		});
	for (let i = 0; i < pages.length; i++) {
		pages[i].children = [];
		pages[i].headings = [];
		pages[i].html = await blocks(pages[i].id, pages[i]);
		pages.splice(i + 1, 0, ...pages[i].children);
	}
	// Links to a mirrored page point at its page here instead of notion.so.
	const urls = new Map(pages.map((p) => [p.id.replace(/-/g, ""), p.url]));
	for (const page of pages) {
		page.html = page.html.replace(/https:\/\/www\.notion\.so\/[^"]*?([0-9a-f]{32})[^"]*/g, (m, id) => urls.get(id) ?? m);
	}
	return pages;
};

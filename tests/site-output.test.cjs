const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { before, after, test } = require('node:test');

const root = path.resolve(__dirname, '..');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'krasowski-site-test-'));
const baseURL = 'https://kacperkrasowski.github.io/';
const read = file => fs.readFileSync(path.join(output, file), 'utf8');
const files = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? files(file) : [file];
});

before(() => {
    execFileSync('hugo', ['--destination', output, '--cleanDestinationDir'], { cwd: root });
});
after(() => fs.rmSync(output, { recursive: true, force: true }));

test('all generated internal links and asset references resolve', () => {
    for (const file of files(output).filter(file => file.endsWith('.html'))) {
        const pageURL = new URL(path.relative(output, file).replace(/index\.html$/, ''), baseURL);
        for (const match of fs.readFileSync(file, 'utf8').matchAll(/<(?:a|link|script|img|iframe)\b[^>]*\b(?:href|src)="([^"]+)"/g)) {
            const target = new URL(match[1], pageURL);
            if (target.origin !== new URL(baseURL).origin) continue;
            let destination = path.join(output, decodeURIComponent(target.pathname));
            if (fs.existsSync(destination) && fs.statSync(destination).isDirectory()) {
                destination = path.join(destination, 'index.html');
            } else if (!path.extname(destination)) {
                destination = path.join(destination, 'index.html');
            }
            assert.ok(fs.existsSync(destination), `${path.relative(output, file)} links to missing ${target.pathname}`);
        }
    }
});

test('named and legacy CV URLs serve the current PDF and exclude build artifacts', () => {
    const current = fs.readFileSync(path.join(root, 'static/cv/out/KrasowskiCV.pdf'));
    for (const url of ['cv/KrasowskiCV.pdf', 'cv/out/KrasowskiCV.pdf', 'cv/CV.pdf', 'cv/out/CV.pdf']) {
        assert.deepEqual(fs.readFileSync(path.join(output, url)), current);
    }
    assert.match(read('index.html'), /href="https:\/\/kacperkrasowski\.github\.io\/cv\/KrasowskiCV\.pdf"/);
    for (const file of files(output)) {
        assert.doesNotMatch(file, /(?:\.(?:tex|aux|log|fls|fdb_latexmk|out|synctex\.gz)|\/\.DS_Store)$/);
    }
});

test('main pages have distinct titles, descriptions, and one main heading', () => {
    const titles = new Set();
    for (const file of ['index.html', 'research/index.html', 'teaching/index.html']) {
        const html = read(file);
        titles.add(html.match(/<title>(.*?)<\/title>/s)[1]);
        assert.match(html, /<meta name="description" content="[^"\s][^"]{30,}"/);
        assert.equal((html.match(/<h1\b/g) || []).length, 1);
        assert.match(html, /aria-label="Toggle color theme"/);
    }
    assert.equal(titles.size, 3);
});

test('research keeps preliminary projects separate and the censorship slides correct', () => {
    const html = read('research/index.html');
    const preliminary = html.split('>Preliminary work</h2>')[1].split(/>Published (?:&amp;|&) Forthcoming<\/h2>/)[0];
    assert.equal((preliminary.match(/<article\b/g) || []).length, 3);
    assert.equal((preliminary.match(/<a\b/g) || []).length, 1);
    assert.match(preliminary, /href="https:\/\/www\.brettmccully\.com\/"[^>]*>Brett McCully<\/a>/);
    assert.match(preliminary, /<h2>Who Gets the Credit\? Generative AI and Citation Patterns in Economics<\/h2>/);
    assert.doesNotMatch(preliminary, /class="button"|>PDF<|>Slides</);
    const censorship = [...html.matchAll(/<article\b[^>]*>[\s\S]*?<\/article>/g)]
        .map(match => match[0]).find(article => article.includes('Impact of Censorship'));
    assert.match(censorship, /href="https:\/\/kacperkrasowski\.github\.io\/research\/impact\/impact_slides\.pdf"/);
    assert.doesNotMatch(censorship, /social_slides\.pdf/);
    assert.doesNotMatch(html, /Working Papers/);
});

test('the Brett dashboard has a direct URL and stays unlisted', () => {
    assert.doesNotMatch(read('research/index.html'), /href="[^"]*\/(?:Brett|who-gets-the-credit)\//);
    assert.doesNotMatch(read('sitemap.xml'), /\/(?:Brett|who-gets-the-credit)\//);
    assert.equal(fs.existsSync(path.join(output, 'research/who-gets-the-credit')), false);
    const dashboard = read('Brett/index.html');
    assert.match(dashboard, /<h1>Who Gets the Credit\? Generative AI and Citation Patterns in Economics<\/h1>/);
    assert.ok(dashboard.includes('id="citation-plot"') && dashboard.includes('id="did-plot"'));
    for (const html of [dashboard, read('Brett/provider-pilot-report.html')]) {
        assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
    }
});

test('structured metadata and feeds omit unknown publication dates', () => {
    for (const file of files(output).filter(file => file.endsWith('.html'))) {
        for (const match of fs.readFileSync(file, 'utf8').matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
            const metadata = JSON.parse(match[1]);
            assert.ok(!metadata.datePublished?.startsWith('0001-'));
            assert.ok(!metadata.dateModified?.startsWith('0001-'));
        }
    }
    assert.doesNotMatch(read('research/index.xml'), /<pubDate>[^<]*0001/);
});

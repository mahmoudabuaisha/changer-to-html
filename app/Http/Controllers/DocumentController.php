<?php

namespace App\Http\Controllers;

use App\Documents\DocumentAnalyzer;
use App\Documents\DocumentBuilder;
use App\Documents\ModelValidator;
use App\Documents\PipelineException;
use App\Documents\Proofreader;
use App\Documents\Toolbox;
use App\Http\Requests\CornersRequest;
use App\Http\Requests\StoreDocumentRequest;
use App\Jobs\ConvertDocument;
use App\Models\Document;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

class DocumentController extends Controller
{
    public function index(DocumentAnalyzer $analyzer): JsonResponse
    {
        return response()->json([
            'analyzer' => $analyzer->name(),
            'documents' => Document::latest('updated_at')->get()->map($this->summary(...)),
        ]);
    }

    public function store(StoreDocumentRequest $request, DocumentAnalyzer $analyzer): JsonResponse
    {
        $file = $request->file('file');
        $hash = hash_file('sha256', $file->getRealPath());
        // The same file costs nothing the second time.
        $doc = Document::where(['file_hash' => $hash, 'analyzer' => $analyzer->name()])->first();
        if ($doc === null) {
            $doc = Document::create([
                'title' => mb_substr(pathinfo($file->getClientOriginalName(), PATHINFO_FILENAME) ?: 'document', 0, 120),
                'file_hash' => $hash, 'analyzer' => $analyzer->name(),
                'extension' => StoreDocumentRequest::TYPES[$file->getMimeType()],
            ]);
            File::ensureDirectoryExists($doc->dir());
            $file->move($doc->dir(), basename($doc->originalPath()));
            ConvertDocument::dispatch($doc->id);
        }

        return response()->json($this->summary($doc->refresh()), 201);
    }

    public function show(Document $document): JsonResponse
    {
        return response()->json($this->summary($document) + ['model' => $document->model === null ? null : json_decode($document->model)]);
    }

    public function status(Document $document): JsonResponse
    {
        return response()->json($this->summary($document));
    }

    public function update(Request $request, Document $document, ModelValidator $validator): JsonResponse
    {
        $model = json_decode($request->getContent(), true);
        abort_unless(is_array($model) && $document->status === 'ready' && $validator->isValid($request->getContent()), 422, 'invalid_model');

        return DB::transaction(function () use ($model, $document) {
            $doc = Document::lockForUpdate()->findOrFail($document->id);
            abort_if($model['revision'] !== $doc->revision, 409, 'stale_revision');

            $before = $this->tokens(json_decode($doc->model, true));
            $changes = [];
            foreach ($model['pages'] as &$page) {
                foreach ($page['elements'] as &$e) {
                    if (! isset($e['body'])) {
                        continue;
                    }
                    foreach ($e['body']['lines'] as &$line) {
                        foreach ($line['tokens'] as &$t) {
                            $old = $before[$t['id']] ?? null;
                            unset($before[$t['id']]);
                            // What the original said is written once; an editor cannot rewrite it.
                            $t['evidence']['originalText'] = $old['evidence']['originalText'] ?? null;
                            if (($old['text'] ?? null) !== $t['text']) {
                                $changes[] = [$t['id'], $old['text'] ?? null, $t['text']];
                            }
                        }
                        unset($t);
                    }
                    unset($line);
                }
                unset($e);
            }
            unset($page);
            foreach ($before as $id => $old) {
                $changes[] = [$id, $old['text'], null];
            }

            $stored = json_decode($doc->model, true);
            $model['revision'] = $doc->revision + 1;
            $model['id'] = $stored['id'];
            $model['convertedContentHash'] = $stored['convertedContentHash'];
            $model['contentHash'] = DocumentBuilder::contentHash($model['pages']);
            $doc->update(['model' => json_encode($model, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE), 'revision' => $model['revision']]);
            foreach ($changes as [$id, $old, $new]) {
                $doc->changes()->create(['revision' => $model['revision'], 'token_id' => $id, 'old_value' => $old, 'new_value' => $new, 'created_at' => now()]);
            }

            return response()->json(['revision' => $model['revision'], 'contentHash' => $model['contentHash'], 'changes' => count($changes)]);
        });
    }

    /** Asks again for spelling mistakes, on the text as it is saved now. */
    public function proofread(Document $document, Proofreader $proofreader): JsonResponse
    {
        abort_unless($document->status === 'ready', 409, 'not_ready');
        abort_unless($document->analyzer === 'claude', 409, 'needs_key');
        try {
            $notes = $proofreader->notes($document, json_decode($document->model, true));
        } catch (PipelineException $e) {
            abort(502, $e->getMessage());
        }

        return response()->json(['notes' => $notes, 'cost_micro_usd' => $document->cost_micro_usd]);
    }

    public function retry(Document $document): JsonResponse
    {
        abort_unless($document->status === 'failed', 409, 'not_failed');
        $document->update(['status' => 'queued', 'error' => null]);
        ConvertDocument::dispatch($document->id);

        return response()->json($this->summary($document));
    }

    public function image(Document $document, int $page, string $view): BinaryFileResponse
    {
        $file = $document->pageDir($page).($view === 'raw' ? '/raw.png' : '/page.png');
        abort_unless(is_file($file), 404);

        return response()->file($file, ['Content-Type' => 'image/png', 'Cache-Control' => 'private, no-cache']);
    }

    /** Straightens one page again from the corners the user placed. Edits on that page are replaced. */
    public function corners(CornersRequest $request, Document $document, int $page): JsonResponse
    {
        abort_unless(is_file($document->pageDir($page).'/raw.png'), 404);
        // Only one request can claim the document, so two conversions never run on it together.
        $claimed = Document::whereKey($document->id)->where(['status' => 'ready', 'revision' => $request->integer('revision')])->update(['status' => 'queued', 'error' => null, 'page' => $page]);
        abort_unless($claimed === 1, 409, 'stale_revision');
        $next = $document->nextDir($page);
        File::deleteDirectory($next);
        File::ensureDirectoryExists($next);
        File::copy($document->pageDir($page).'/raw.png', "$next/raw.png");
        File::put("$next/corners.json", json_encode($request->validated('corners')));
        ConvertDocument::dispatch($document->id, $page);

        return response()->json($this->summary($document->refresh()), 202);
    }

    public function asset(Document $document, string $hash): BinaryFileResponse
    {
        $file = $this->assetFile($document, $hash);
        abort_if($file === null, 404);

        return response()->file($file, ['Content-Type' => 'image/png', 'Cache-Control' => 'private, max-age=31536000, immutable']);
    }

    public function pdf(Document $document, Toolbox $tools): BinaryFileResponse
    {
        abort_unless($document->status === 'ready', 409, 'not_ready');
        $model = json_decode($document->model, true);
        $assets = [];
        foreach ($model['pages'] as $page) {
            foreach ($page['elements'] as $e) {
                if (isset($e['asset'])) {
                    $assets[$e['asset']] = $this->assetFile($document, substr($e['asset'], 7)) ?? abort(500, 'helper_failed');
                }
            }
        }
        $raw = $document->dir('export-'.bin2hex(random_bytes(4)).'.pdf');
        $final = "$raw.final.pdf";
        try {
            $tools->node('export.mjs', ['document' => $model, 'assets' => (object) $assets, 'format' => 'pdf', 'out' => $raw]);
            $tools->python('pdf_text.py', [$raw, $final, $document->title]);
        } finally {
            File::delete($raw);
        }

        return response()->download($final, "{$document->title}.pdf")->deleteFileAfterSend();
    }

    private function assetFile(Document $d, string $hash): ?string
    {
        return File::glob($d->dir("pages/*/$hash.png"))[0] ?? null;
    }

    /** @return array<string, mixed> */
    private function summary(Document $d): array
    {
        return $d->only(['id', 'title', 'analyzer', 'status', 'step', 'error', 'revision', 'cost_micro_usd', 'page', 'page_count']) + ['updated_at' => $d->updated_at->toIso8601String()];
    }

    /**
     * @param  array<string, mixed>  $model
     * @return array<string, array<string, mixed>>
     */
    private function tokens(array $model): array
    {
        $out = [];
        foreach ($model['pages'] as $page) {
            foreach ($page['elements'] as $e) {
                foreach ($e['body']['lines'] ?? [] as $line) {
                    foreach ($line['tokens'] as $t) {
                        $out[$t['id']] = $t;
                    }
                }
            }
        }

        return $out;
    }
}

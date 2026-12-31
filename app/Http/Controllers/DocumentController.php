<?php

namespace App\Http\Controllers;

use App\Documents\Assets;
use App\Documents\Commander;
use App\Documents\DocumentAnalyzer;
use App\Documents\ModelValidator;
use App\Documents\PipelineException;
use App\Documents\Proofreader;
use App\Documents\Revisions;
use App\Documents\Exporter;
use App\Documents\Toolbox;
use App\Http\Requests\CommandRequest;
use App\Http\Requests\CornersRequest;
use App\Http\Requests\ExportRequest;
use App\Http\Requests\ImageRequest;
use App\Http\Requests\ModeRequest;
use App\Http\Requests\StoreDocumentRequest;
use App\Jobs\ConvertDocument;
use App\Models\Document;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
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

    public function update(Request $request, Document $document, ModelValidator $validator, Revisions $revisions): JsonResponse
    {
        $model = json_decode($request->getContent(), true);
        abort_unless(is_array($model) && $document->status === 'ready' && $validator->isValid($request->getContent()), 422, 'invalid_model');

        return response()->json($revisions->save($document, $model));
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

    /** Asks Claude about a sentence the browser could not understand by itself. Nothing is changed here. */
    public function command(CommandRequest $request, Document $document, Commander $commander, DocumentAnalyzer $analyzer): JsonResponse
    {
        abort_unless($document->status === 'ready' && $document->revision === $request->integer('revision'), 409, 'stale_revision');
        abort_unless($analyzer->name() === 'claude', 409, 'needs_key');
        try {
            $answer = $commander->understand($document, $request->validated('text'), $request->validated('today'));
        } catch (PipelineException $e) {
            abort(502, $e->getMessage());
        }

        return response()->json($answer + ['cost_micro_usd' => $document->cost_micro_usd]);
    }

    /** Reads the original file again from the start. The present version is kept in the history. */
    public function reconvert(Request $request, Document $document, DocumentAnalyzer $analyzer, Revisions $revisions): JsonResponse
    {
        abort_if($document->from_template, 409, 'made_from_template');
        $other = Document::where(['file_hash' => $document->file_hash, 'analyzer' => $analyzer->name()])->whereKeyNot($document->id)->exists();
        abort_if($other, 409, 'read_elsewhere');
        $revision = $request->validate(['revision' => ['required', 'integer']])['revision'];
        $claimed = Document::whereKey($document->id)->where(['status' => 'ready', 'revision' => $revision])->update(['status' => 'queued', 'error' => null, 'page' => 0]);
        abort_unless($claimed === 1, 409, 'stale_revision');
        $revisions->keep($document, 'reconvert');
        $revisions->archive($document, $revision);
        File::deleteDirectory($document->dir('pages'));
        File::delete($document->dir('pages.json'));
        ConvertDocument::dispatch($document->id);

        return response()->json($this->summary($document->refresh()), 202);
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
    public function corners(CornersRequest $request, Document $document, int $page, Revisions $revisions): JsonResponse
    {
        return $this->convertPage($document, $page, $request->integer('revision'), 'corners', $request->validated('corners'), $revisions);
    }

    /** Builds one page again the other way: redrawn from scratch, or live text over its artwork. */
    public function mode(ModeRequest $request, Document $document, int $page, Revisions $revisions): JsonResponse
    {
        return $this->convertPage($document, $page, $request->integer('revision'), 'mode', ['mode' => $request->validated('mode')], $revisions);
    }

    /** @param array<mixed> $choice what the user chose; the other choices for this page stay as they were */
    private function convertPage(Document $document, int $page, int $revision, string $what, array $choice, Revisions $revisions): JsonResponse
    {
        $now = $document->pageDir($page);
        abort_unless(is_file("$now/raw.png"), 404);
        abort_if($document->from_template, 409, 'made_from_template');
        // Only one request can claim the document, so two conversions never run on it together.
        $claimed = Document::whereKey($document->id)->where(['status' => 'ready', 'revision' => $revision])->update(['status' => 'queued', 'error' => null, 'page' => $page]);
        abort_unless($claimed === 1, 409, 'stale_revision');
        $revisions->keep($document, $what);
        $next = $document->nextDir($page);
        File::deleteDirectory($next);
        File::ensureDirectoryExists($next);
        foreach (['raw.png', 'corners.json', 'mode.json'] as $file) {
            if (is_file("$now/$file")) {
                File::copy("$now/$file", "$next/$file");
            }
        }
        File::put("$next/$what.json", json_encode($choice));
        ConvertDocument::dispatch($document->id, $page);

        return response()->json($this->summary($document->refresh()), 202);
    }

    /** Stores a picture for one page. The document changes only when the editor saves it with the picture in it. */
    public function picture(ImageRequest $request, Document $document, int $page, Toolbox $tools): JsonResponse
    {
        abort_unless($document->status === 'ready' && is_dir($document->pageDir($page)), 409, 'not_ready');
        try {
            $stored = $tools->python('to_png.py', [$request->file('file')->getRealPath(), $document->pageDir($page)]);
        } catch (PipelineException $e) {
            abort(422, $e->getMessage());
        }

        return response()->json(json_decode($stored), 201);
    }

    public function asset(Document $document, string $hash): BinaryFileResponse
    {
        $file = $document->assetFile($hash);
        abort_if($file === null, 404);

        return response()->file($file, ['Content-Type' => 'image/png', 'Cache-Control' => 'private, max-age=31536000, immutable']);
    }

    public function export(ExportRequest $request, Document $document, Exporter $exporter): BinaryFileResponse
    {
        abort_unless($document->status === 'ready', 409, 'not_ready');
        $file = $exporter->export($document, $request->validated('format'), $request->integer('dpi', 300), $request->has('page') ? $request->integer('page') : null);

        return response()->download($file['path'], self::fileName($file['name']))->deleteFileAfterSend();
    }

    public function changes(Request $request, Document $document, Exporter $exporter): BinaryFileResponse
    {
        abort_unless($document->status === 'ready', 409, 'not_ready');
        $file = $exporter->summary($document, $request->validate(['locale' => ['required', 'in:ar,en']])['locale']);

        return response()->download($file['path'], self::fileName($file['name']))->deleteFileAfterSend();
    }

    /** The title comes from the name of an uploaded file, so it may hold what a file name cannot. */
    private static function fileName(string $name): string
    {
        return trim(preg_replace('~[\\\\/%:*?"<>|\x00-\x1f]+~u', '-', $name) ?? 'document');
    }

    /** @return array<string, mixed> */
    private function summary(Document $d): array
    {
        return $d->only(['id', 'title', 'analyzer', 'status', 'step', 'error', 'revision', 'cost_micro_usd', 'page', 'page_count', 'from_template']) + ['updated_at' => $d->updated_at->toIso8601String()];
    }
}

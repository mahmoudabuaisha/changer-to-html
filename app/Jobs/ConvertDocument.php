<?php

namespace App\Jobs;

use App\Documents\DocumentBuilder;
use App\Documents\ModelValidator;
use App\Documents\PagePipeline;
use App\Documents\PipelineException;
use App\Documents\Toolbox;
use App\Documents\ValueParser;
use App\Models\Document;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\File;
use Throwable;

/** Each step leaves its result on disk, so a retry continues from the page and step that failed. */
class ConvertDocument implements ShouldQueue
{
    use Queueable;

    public int $timeout = 3600;

    public int $tries = 1;

    /** @param int|null $page convert only this page again, from the corners the user chose */
    public function __construct(public int $documentId, public ?int $page = null) {}

    public function handle(Toolbox $tools, PagePipeline $pipeline, DocumentBuilder $builder, ModelValidator $validator): void
    {
        $doc = Document::find($this->documentId);
        if ($doc === null) {
            return;
        }
        try {
            $doc->update(['status' => 'working', 'step' => 'opening', 'error' => null, 'page' => $this->page ?? 0]);
            $this->page === null ? $this->all($doc, $tools, $pipeline, $builder, $validator) : $this->one($doc, $this->page, $pipeline, $builder, $validator);
        } catch (Throwable $e) {
            $this->stop($doc, $e instanceof PipelineException ? $e->getMessage() : 'unexpected');
            if (! $e instanceof PipelineException) {
                // Class and place only: a message or trace could carry document text.
                logger()->error('Conversion failed', ['document' => $doc->id, 'type' => $e::class, 'at' => basename($e->getFile()).':'.$e->getLine()]);
                if (app()->runningUnitTests()) {
                    throw $e;
                }
            }
        }
    }

    private function all(Document $doc, Toolbox $tools, PagePipeline $pipeline, DocumentBuilder $builder, ModelValidator $validator): void
    {
        if (! is_file($doc->dir('pages.json'))) {
            $tools->python('intake.py', [$doc->originalPath(), $doc->dir()]);
        }
        $infos = File::json($doc->dir('pages.json'));
        $doc->update(['page_count' => count($infos)]);

        $read = [];
        foreach ($infos as $i => $info) {
            $read[$i] = $pipeline->read($doc, $doc->pageDir($i + 1), $i + 1, $info, fn (string $s) => $doc->update(['step' => $s, 'page' => $i + 1]));
        }
        $texts = array_map(fn ($a): string => implode(' ', array_filter(array_column($a->lines, 'text'))), $read);
        if (trim(implode('', $texts)) === '' && array_sum(array_map(fn ($a): int => count($a->lines), $read)) === 0) {
            throw new PipelineException('no_text_found');
        }
        // One currency for the whole document: later pages often show amounts without a symbol.
        $currency = ValueParser::currency(implode(' ', $texts), array_values(array_filter(array_column(array_map(fn ($a): array => $a->toArray(), $read), 'currency')))[0] ?? null);

        $pages = [];
        foreach ($infos as $i => $info) {
            $pages[] = $pipeline->build($doc, $doc->pageDir($i + 1), $i + 1, $info, $read[$i], $currency, 'p'.($i + 1).'x', fn (string $s) => $doc->update(['step' => $s, 'page' => $i + 1]));
        }
        $this->finish($doc, $builder->document($pages, $currency, "doc_{$doc->id}", $doc->title, $infos), $validator);
    }

    /** The other pages keep the user's edits. The old page is replaced only when the new one is complete. */
    private function one(Document $doc, int $n, PagePipeline $pipeline, DocumentBuilder $builder, ModelValidator $validator): void
    {
        $model = json_decode($doc->model, true);
        $dir = $doc->nextDir($n);
        $infos = File::json($doc->dir('pages.json'));
        $step = fn (string $s) => $doc->update(['step' => $s]);
        $analysis = $pipeline->read($doc, $dir, $n, $infos[$n - 1], $step);
        if ($analysis->lines === []) {
            throw new PipelineException('no_text_found');
        }
        $model['pages'][$n - 1] = $pipeline->build($doc, $dir, $n, $infos[$n - 1], $analysis, $model['currency'], "p{$n}r{$doc->revision}x", $step);
        $model['revision'] = $doc->revision + 1;
        $edited = $model['contentHash'] === $model['convertedContentHash'] ? null : $model['convertedContentHash'];
        $model = $builder->sealed($model, $infos);
        // Edits on the other pages still count as changes to the original.
        $model['convertedContentHash'] = $edited ?? $model['convertedContentHash'];
        $this->finish($doc, $model, $validator, function () use ($doc, $dir, $n): void {
            File::deleteDirectory($doc->pageDir($n));
            File::moveDirectory($dir, $doc->pageDir($n));
        });
    }

    /** @param array<string, mixed> $model */
    private function finish(Document $doc, array $model, ModelValidator $validator, ?callable $before = null): void
    {
        $json = json_encode($model, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
        if (! $validator->isValid($json)) {
            throw new PipelineException('invalid_model');
        }
        $before && $before();
        $doc->update(['model' => $json, 'revision' => $model['revision'], 'status' => 'ready', 'step' => null, 'page' => 0]);
    }

    /** A finished document stays usable when only one page's new corners failed. */
    private function stop(Document $doc, string $code): void
    {
        if ($this->page !== null) {
            File::deleteDirectory($doc->nextDir($this->page));
        }
        $doc->update(['status' => $this->page === null ? 'failed' : 'ready', 'error' => $code]);
    }

    public function failed(): void
    {
        if ($doc = Document::whereKey($this->documentId)->whereIn('status', ['queued', 'working'])->first()) {
            $this->stop($doc, 'unexpected');
        }
    }
}

<?php

namespace App\Jobs;

use App\Documents\DocumentAnalyzer;
use App\Documents\DocumentBuilder;
use App\Documents\ModelValidator;
use App\Documents\PagePipeline;
use App\Documents\PipelineException;
use App\Documents\Proofreader;
use App\Documents\Revisions;
use App\Documents\Toolbox;
use App\Documents\ValueParser;
use App\Models\Document;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;
use Throwable;

/** Each step leaves its result on disk, so a retry continues from the page and step that failed. */
class ConvertDocument implements ShouldQueue
{
    use Queueable;

    public int $timeout = 3600;

    public int $tries = 1;

    /** @param int|null $page convert only this page again, from the corners or the mode the user chose */
    public function __construct(public int $documentId, public ?int $page = null) {}

    public function handle(PagePipeline $pipeline, DocumentBuilder $builder, ModelValidator $validator, Toolbox $tools, Proofreader $proofreader, DocumentAnalyzer $analyzer): void
    {
        $doc = Document::find($this->documentId);
        if ($doc === null) {
            return;
        }
        try {
            $doc->update(['status' => 'working', 'step' => 'opening', 'error' => null, 'page' => $this->page ?? 0]);
            [$model, $before] = $this->page === null ? $this->all($doc, $tools, $pipeline, $builder) : $this->one($doc, $this->page, $pipeline, $builder);
            $this->finish($doc, $model, $before, $validator, $tools, $proofreader);
            if ($this->page === null) {
                $doc->update(['analyzer' => $analyzer->name()]);
            }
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

    /** @return array{array<string, mixed>, null} */
    private function all(Document $doc, Toolbox $tools, PagePipeline $pipeline, DocumentBuilder $builder): array
    {
        if (! is_file($doc->dir('pages.json'))) {
            $tools->python('intake.py', [$doc->originalPath(), $doc->dir()]);
        }
        $infos = File::json($doc->dir('pages.json'));
        $doc->update(['page_count' => count($infos)]);

        $this->together($doc, count($infos), 'read', 'reading.json');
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

        $this->together($doc, count($infos), 'build', 'built.json', $currency);
        $pages = [];
        foreach ($infos as $i => $info) {
            $pages[] = $pipeline->build($doc, $doc->pageDir($i + 1), $i + 1, $info, $read[$i], $currency, 'p'.($i + 1).'x', fn (string $s) => $doc->update(['step' => $s, 'page' => $i + 1]));
        }

        // A document that is read again goes on from its revision.
        return [['revision' => $doc->revision + 1] + $builder->document($pages, $currency, "doc_{$doc->id}", $doc->title, $infos), null];
    }

    /**
     * The other pages keep the user's edits. The old page is replaced only when the new one is complete.
     *
     * @return array{array<string, mixed>, callable(): void}
     */
    private function one(Document $doc, int $n, PagePipeline $pipeline, DocumentBuilder $builder): array
    {
        $model = json_decode($doc->model, true);
        $dir = $doc->nextDir($n);
        $infos = File::json($doc->dir('pages.json'));
        $step = fn (string $s) => $doc->update(['step' => $s]);
        $analysis = $pipeline->read($doc, $dir, $n, $infos[$n - 1], $step);
        if ($analysis->lines === []) {
            throw new PipelineException('no_text_found');
        }
        // A page the user continued on another sheet is two pages of the document and one of the file.
        $mine = array_keys(array_filter($model['pages'], fn (array $p): bool => $p['source']['pageIndex'] === $n - 1));
        array_splice($model['pages'], $mine[0] ?? count($model['pages']), 1, [$pipeline->build($doc, $dir, $n, $infos[$n - 1], $analysis, $model['currency'], "p{$n}r{$doc->revision}x", $step)]);
        foreach (array_reverse(array_slice($mine, 1)) as $rest) {
            array_splice($model['pages'], $rest, 1);
        }
        $model['revision'] = $doc->revision + 1;
        if (count($infos) === 1) {
            unset($model['contentChanged']); // the edits went with the page
        }
        $edited = $model['contentHash'] === $model['convertedContentHash'] ? null : $model['convertedContentHash'];
        $model = $builder->sealed($model, $infos);
        // Edits on the other pages still count as changes to the original.
        $model['convertedContentHash'] = $edited ?? $model['convertedContentHash'];

        return [$model, function () use ($doc, $dir, $n): void {
            app(Revisions::class)->archive($doc, $doc->revision);
            File::deleteDirectory($doc->pageDir($n));
            File::moveDirectory($dir, $doc->pageDir($n));
        }];
    }

    /** @param array<string, mixed> $model */
    private function finish(Document $doc, array $model, ?callable $before, ModelValidator $validator, Toolbox $tools, Proofreader $proofreader): void
    {
        $doc->update(['step' => 'verify']);
        try {
            $notes = $proofreader->notes($doc, $model);
            $model = $notes === [] ? $model : ['languageNotes' => $notes] + $model;
        } catch (PipelineException) {
            // The document itself is complete. The spelling check can be asked for again in the editor.
        }
        $json = $tools->node('link.mjs', $model);
        if (! $validator->isValid($json)) {
            throw new PipelineException('invalid_model');
        }
        $before && $before();
        $doc->update(['model' => $json, 'revision' => $model['revision'], 'page_count' => count($model['pages']), 'status' => 'ready', 'step' => null, 'page' => 0]);
    }

    /** A document that was finished before stays as it was when reading it again fails. */
    private function stop(Document $doc, string $code): void
    {
        if ($this->page !== null) {
            File::deleteDirectory($doc->nextDir($this->page));
        }
        if ($this->page === null && $doc->model !== null) {
            app(Revisions::class)->unarchive($doc);
        }
        $doc->update(['status' => $doc->model === null ? 'failed' : 'ready', 'error' => $code]);
    }

    /**
     * Pages do not depend on each other, so several are worked on at once. Every step leaves its result in a
     * file, and the caller goes on from those files.
     *
     * @param  array<string, mixed>|null  $currency
     */
    private function together(Document $doc, int $pages, string $step, string $file, ?array $currency = null): void
    {
        $most = min((int) config('documents.parallel'), $pages);
        $left = array_values(array_filter(range(1, $pages), fn (int $n): bool => ! is_file($doc->pageDir($n)."/$file")));
        if ($most < 2 || count($left) < 2) {
            return;
        }
        $running = [];
        $done = $pages - count($left);
        $doc->update(['step' => $step, 'page' => max(1, $done)]);
        while ($left !== [] || $running !== []) {
            while ($left !== [] && count($running) < $most) {
                $running[] = Process::path(base_path())->timeout($this->timeout)->start([PHP_BINARY, 'artisan', 'documents:page', (string) $doc->id, (string) array_shift($left), $step, (string) json_encode($currency)]);
            }
            usleep(100_000);
            $still = array_filter($running, fn ($p): bool => $p->running());
            if (count($still) < count($running)) {
                $done += count($running) - count($still);
                $doc->update(['page' => $done]);
                $running = array_values($still);
            }
        }
    }

    public function failed(): void
    {
        if ($doc = Document::whereKey($this->documentId)->whereIn('status', ['queued', 'working'])->first()) {
            $this->stop($doc, 'unexpected');
        }
    }
}

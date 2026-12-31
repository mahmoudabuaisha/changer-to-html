<?php

namespace App\Console\Commands;

use App\Documents\PagePipeline;
use App\Models\Document;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\File;
use Throwable;

/**
 * Does one step for one page and leaves the result in the page's folder. The conversion job starts several
 * of these at once and then goes on from the files. It says nothing about a failure: the job does the
 * step again itself, and reports what goes wrong there.
 */
class ConvertPage extends Command
{
    protected $signature = 'documents:page {document} {page} {step : read or build} {currency=null : JSON}';

    protected $hidden = true;

    public function handle(PagePipeline $pipeline): int
    {
        $n = (int) $this->argument('page');
        try {
            $doc = Document::findOrFail((int) $this->argument('document'));
            $info = File::json($doc->dir('pages.json'))[$n - 1];
            $quiet = function (string $step): void {};
            $read = $pipeline->read($doc, $doc->pageDir($n), $n, $info, $quiet);
            if ($this->argument('step') === 'build') {
                $pipeline->build($doc, $doc->pageDir($n), $n, $info, $read, json_decode((string) $this->argument('currency'), true), "p{$n}x", $quiet);
            }

            return self::SUCCESS;
        } catch (Throwable) {
            return self::FAILURE;
        }
    }
}

<?php

namespace App\Documents;

use Illuminate\Support\Facades\Process;

/** Runs the Python and Node helpers. Their output can contain document text, so it is never logged. */
class Toolbox
{
    private const KNOWN = ['unreadable_image', 'image_too_small', 'unreadable_pdf', 'pdf_locked', 'too_many_pages'];

    /** @param list<string> $args */
    public function python(string $script, array $args): string
    {
        return $this->run([config('documents.python'), base_path("worker/$script"), ...$args], null);
    }

    /**
     * @param  array<string, mixed>  $input
     */
    public function node(string $script, array $input): string
    {
        return $this->run([config('documents.node'), '--no-warnings', base_path("tools/$script")], json_encode($input, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));
    }

    /** @param list<string> $command */
    private function run(array $command, ?string $input): string
    {
        // The API key must not reach helper processes.
        // Without PYTHONUTF8, Python on Windows writes and reads Arabic in an old code page.
        $process = Process::timeout(240)->env(['OMP_THREAD_LIMIT' => '1', 'PYTHONUTF8' => '1', 'ANTHROPIC_API_KEY' => false]);
        $result = ($input === null ? $process : $process->input($input))->run($command);
        if ($result->failed()) {
            foreach (self::KNOWN as $code) {
                if (str_contains($result->errorOutput(), $code)) {
                    throw new PipelineException($code);
                }
            }
            throw new PipelineException('helper_failed:'.self::place($result->errorOutput()));
        }

        return $result->output();
    }

    /** Where a helper stopped, such as "analyze.py:433 IndexError". Never its message, which could carry document text. */
    private static function place(string $trace): string
    {
        preg_match_all('/(?:worker|tools)[\\\\\/](\w+\.(?:py|mjs))(?:", line |:)(\d+)/', $trace, $at, PREG_SET_ORDER);
        preg_match_all('/^(?:\w+\.)*(\w*(?:Error|Exception|Exit|Interrupt))\b/m', $trace, $type);
        // Python names the innermost place last, Node first.
        $here = str_contains($trace, 'Traceback') ? end($at) : reset($at);

        return trim(($here ? "$here[1]:$here[2]" : '').' '.(end($type[1]) ?: ''));
    }
}

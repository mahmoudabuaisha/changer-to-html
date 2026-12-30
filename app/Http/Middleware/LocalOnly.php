<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** The server listens on 127.0.0.1; checking the Host header also stops other websites reaching it through DNS rebinding. */
class LocalOnly
{
    public function handle(Request $request, Closure $next): Response
    {
        abort_unless(in_array($request->getHost(), ['127.0.0.1', 'localhost'], true), 403);
        $response = $next($request);
        $response->headers->set('X-Content-Type-Options', 'nosniff');
        $response->headers->set('X-Frame-Options', 'DENY');
        $response->headers->set('Referrer-Policy', 'no-referrer');
        if (! app()->isLocal() || ! is_file(public_path('hot'))) {
            $response->headers->set('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
        }

        return $response;
    }
}

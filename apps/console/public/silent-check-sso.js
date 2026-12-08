// Development/production silent SSO bounce page script.
// The parent (console) origin is the only allowed postMessage target; never
// use a wildcard target. Keep this file external so the document CSP can use
// script-src 'self' without inline-script allowances. Silent SSO is
// opportunistic: a blocked iframe must never prevent explicit sign-in.
parent.postMessage(location.href, location.origin);

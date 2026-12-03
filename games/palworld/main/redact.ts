// The command line as the window may show it (nothing secret is on it today; kept so a future
// argument with a password never leaks into the Details view).
export function redactArgs(args: string[]): string[] {
  return args.map(a => (/^-(adminpassword|serverpassword)=/i.test(a) ? `${a.split('=')[0]}=********` : a))
}

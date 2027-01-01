#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Who signs Lattice for Windows (47.13, docs/desktop.md).
 *
 * The certificate stays where its maker puts it, on a card or in their cloud,
 * and Windows shows it among the user's own once it is connected. What is
 * written here is only which one: `~/.lattice/signing.json`, outside the
 * repository, as `{ "windows": "<thumbprint>", "timestamp": "http://time.certum.pl" }`.
 */
export const SIGNING = join(homedir(), '.lattice', 'signing.json')
const TIMESTAMP = 'http://time.certum.pl'

/** What Tauri signs with: the program, the installer's parts, the uninstaller and the installer. Null without a certificate. */
export function windowsSigning(path = SIGNING) {
  if (!existsSync(path)) return null
  const { windows, timestamp = TIMESTAMP } = JSON.parse(readFileSync(path, 'utf8'))
  const certificateThumbprint = windows?.replace(/[^0-9a-f]/gi, '').toUpperCase()
  if (certificateThumbprint?.length !== 40) throw new Error(`${path} should say which certificate: "windows", its thumbprint of 40 figures`)
  // without the time, every installer would stop being trusted the day the certificate ends
  return { certificateThumbprint, digestAlgorithm: 'sha256', timestampUrl: timestamp, tsp: true }
}

const powershell = (text) => execFileSync('powershell', ['-NoProfile', '-Command', text], { encoding: 'utf8' }).trim()

/** What Windows itself thinks of a file: `status` is "Valid" when whoever downloads it will see the name and no warning about it. */
export function signatureOf(path) {
  const said = powershell(`$s = Get-AuthenticodeSignature -LiteralPath '${path.replaceAll("'", "''")}'; @{ status = "$($s.Status)"; by = "$($s.SignerCertificate.Subject)"; thumbprint = "$($s.SignerCertificate.Thumbprint)"; timed = [bool]$s.TimeStamperCertificate } | ConvertTo-Json -Compress`)
  return JSON.parse(said)
}

/** `node scripts/sign-windows.mjs`: the certificates there are, to copy the right one from. */
if (process.argv[1]?.endsWith('sign-windows.mjs')) {
  const found = powershell(`Get-ChildItem Cert:\\CurrentUser\\My -CodeSigningCert | Where-Object { $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) } | ForEach-Object { "$($_.Thumbprint)  until $($_.NotAfter.ToString('yyyy-MM-dd'))  $($_.Subject)" }`)
  console.log(found || 'Windows has no certificate to sign programs with: connect the card, or open the app of whoever gave it to you.')
  console.log(existsSync(SIGNING) ? `\n${SIGNING} names ${windowsSigning().certificateThumbprint}` : `\n${SIGNING} is not there yet`)
}

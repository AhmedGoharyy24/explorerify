// Idle memory on Home. Usage: node scripts/idle.mjs <explorerify.exe> [extra browser arguments]
import { execFileSync } from 'node:child_process'; import { launch, sleep } from './driver.mjs';
const { app, finish, until } = await launch(process.argv[2], process.env.TEMP + '/idle-out', { args: process.argv[3] });
await until(`document.querySelectorAll('.nav').length>=9`); await sleep(5000);
console.log(process.argv[3] ?? '(default)', '\n  ', execFileSync('powershell', ['-NoProfile', '-Command', `$a=Get-CimInstance Win32_Process;$q=@(${app.pid});$o=@();$t=0;while($q.Count){$i=$q[0];$q=@($q|Select -Skip 1);$p=$a|?{$_.ProcessId -eq $i};$k=if($p.CommandLine -match '--type=(\\S+)'){$Matches[1]}elseif($i -eq ${app.pid}){'app'}else{'browser'};$m=[math]::Round($p.PrivatePageCount/1MB);$t+=$m;$o+="$k $m";$q+=@($a|?{$_.ParentProcessId -eq $i}|%{$_.ProcessId})};"total $t MB: "+($o -join ', ')`]).toString().trim());
finish(); 

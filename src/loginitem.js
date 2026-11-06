// Starts the app at sign-in through a Task Scheduler logon task. Windows holds
// every Run key entry back for about ten seconds after sign-in, and for a screen
// filter those are seconds of unfiltered light. A logon task has no such wait, and
// a task for your own account does not need admin rights.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const TASK_NAME = 'fckBlue';

function escapeXml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function quoteArg(arg) {
  return arg.includes(' ') ? `"${arg}"` : arg;
}

function taskXml(command, args) {
  const user = escapeXml(`${process.env.USERDOMAIN || os.hostname()}\\${os.userInfo().username}`);
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Starts fckBlue at sign-in</Description></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>true</Enabled><UserId>${user}</UserId></LogonTrigger></Triggers>
  <Principals>
    <Principal id="Author"><UserId>${user}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>4</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec><Command>${escapeXml(command)}</Command><Arguments>${escapeXml(args.map(quoteArg).join(' '))}</Arguments></Exec>
  </Actions>
</Task>
`;
}

function schtasks(args) {
  return new Promise((resolve) => {
    execFile('schtasks', args, { windowsHide: true }, (err) => resolve(!err));
  });
}

// Resolves true when the task now matches: present if enabled, gone if not.
async function set(enabled, command, args) {
  if (!enabled) {
    await schtasks(['/delete', '/tn', TASK_NAME, '/f']);
    return true;
  }
  const file = path.join(os.tmpdir(), `fckBlue-task-${process.pid}.xml`);
  try {
    // schtasks only reliably reads task XML as UTF-16 with a byte order mark.
    fs.writeFileSync(file, `﻿${taskXml(command, args)}`, 'utf16le');
    return await schtasks(['/create', '/tn', TASK_NAME, '/xml', file, '/f']);
  } catch {
    return false;
  } finally {
    fs.rmSync(file, { force: true });
  }
}

module.exports = { set };

---
id: Task-11
title: 'Tell two TASCAM X8 or two Zoom H6 apart: find a device id in their files'
scope: [implementation]
type: feature
status: deferred
statusnote: 'Martin, 2026-12-11: the X8 and the H6 write no serial; defer until a device id is found'
prio: P3
target_version:
milestone:
released_in:
effort: S
estimate: 2000000
depends: [Task-10]
touches: []
created: '2026-12-11T11:54+01:00'
statusdate: '2026-12-11T11:55+01:00'
touched: '2026-12-11T11:55+01:00'
---

# Task-11 · Tell two TASCAM X8 or two Zoom H6 apart: find a device id in their files

[Intro](#intro) · [User Story](#user-story) · [Acceptance Criteria](#acceptance-criteria) · [Demarcation](#demarcation) · [Developer Notice](#developer-notice) · [UAT](#uat) · [Needs input](#needs-input) · [Work log](#work-log) · [Agent Breakdown](#agent-breakdown)

## Intro

Task-10 names each device folder by model and serial number. The TASCAM Portacapture X8 and the Zoom H6 write no
serial into their WAV files: the X8's `CodingHistory` names maker, model and firmware, its `OriginatorReference` is
empty and its `BWF_UMID` zero; the device's serial (shown in its menu) was searched for in every file of an X8 card
(WAVs, `.bin`, `dr-1.sys`, the `.dat`) as text and as a binary number and not found (2026-12-11). Until a device id is
found, both are named by model alone, which is unambiguous only while Martin owns one of each.

Deferred by Martin, 2026-12-11: maybe the `.bin` or another file holds something.

## User Story

As Martin, I want two recorders of the same model told apart, so that each gets its own folder.

## Acceptance Criteria

- If the X8's or the H6's files hold a value that differs between two devices and stays the same on one, the device
  folder carries it as Task-10 names the others.
- If nothing is found, the ticket says where was searched and stays deferred.

## Demarcation

Touches: the device id of the X8 and the H6. Not touched: everything else of Task-10.

## Developer Notice

**Model:** Task-10's device folders. Searching needs a second X8 or H6, or a file from one.

## UAT

## Needs input

## Work log

## Agent Breakdown

_Written by the commit hook (`record-agent-tokens.mjs`); never edit by hand. Times in UTC._

_No agent runs recorded._

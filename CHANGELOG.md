# Changelog

## 1.2.1

- Separated SQLite persistence from scheduling, model generation and verified chat saves.
- Split the queue interface into smaller modules and isolated temporary prompt cleanup.
- Fixed retries at the unresolved-item limit. A retry now reuses its existing slot.
- Added regression tests and documented installation, privacy and recovery for the public source distribution.

## 1.2.0

- Added editing of waiting messages, touch and mouse reordering, and unread indicators shared across devices.
- Protected edited items with a renewable hold and rejected stale queue order changes.

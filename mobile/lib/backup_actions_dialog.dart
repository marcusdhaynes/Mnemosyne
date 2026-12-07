import 'package:flutter/material.dart';

/// Keeps the backup choices reachable on compact displays and at large text sizes.
class BackupActionsDialog extends StatelessWidget {
  const BackupActionsDialog({super.key});

  static const _actions = <String, String>{
    'export': 'Export media and metadata',
    'encrypt': 'Create encrypted backup',
    'decrypt': 'Restore encrypted backup',
    'backup': 'Create unencrypted backup folder',
    'restore': 'Restore trusted backup folder',
    'switch': 'Switch local library on next launch',
    'cleanup': 'Remove stale temporary plaintext',
    'previews': 'Rebuild missing previews',
  };

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: const Text('Library backup and recovery'),
    scrollable: true,
    content: SizedBox(
      width: 460,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text(
            'Backups contain a local database and copies of available originals, '
            'including sensitive OCR, locations and face information. Choose an '
            'encrypted archive or an unencrypted folder. Missing source media '
            'remains listed. Restore into a separate library; existing libraries '
            'are preserved.',
          ),
          for (final action in _actions.entries)
            ListTile(
              title: Text(action.value),
              onTap: () => Navigator.pop(context, action.key),
            ),
        ],
      ),
    ),
    actions: [
      TextButton(onPressed: () => Navigator.pop(context), child: const Text('Close')),
    ],
  );
}

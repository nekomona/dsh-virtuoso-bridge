# Synthetic denial: no filesystem mutation required.
raise OSError(30, 'Read-only file system')

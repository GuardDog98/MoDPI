
# MoDPI

**An open-source application designed to bypass DPI restrictions and provide a more open internet experience.**

MoDPI is a Windows application designed to help bypass internet restrictions based on DPI (Deep Packet Inspection). The project also includes a browser extension with ad and tracker filtering capabilities.

## Features

- **DPI Bypass:** A connection mechanism designed to bypass DPI-based restrictions.
- **Ad and Tracker Blocking:** Filters advertisements, trackers, and certain intrusive page elements through the browser extension.
- **YouTube Filtering:** Includes filtering mechanisms targeting YouTube advertising elements.
- **Customizable Filters:** Manage filtering options and blocking settings through the extension's popup panel.
- **Open Source:** The project's source code is available on GitHub for review and community contributions.

## Installation

You can download the latest Windows installer from the project's [GitHub Releases](https://github.com/MotionStudioTr/MoDPI/releases) page.

1. Open the latest release.
2. Download the Windows installer.
3. Run the installer and follow the on-screen instructions.
4. Launch the application and configure the available settings.

## Browser Extension

The browser extension's source files are located in the `extension/` directory of this repository.

For detailed information about its filters, settings, and installation instructions, see [extension/README.md](extension/README.md).

## Development Setup

MoDPI uses Node.js and Electron. To set up the development environment, clone the repository and install its dependencies:

```bash
npm install
```

To start the application in development mode:

```bash
npm start
```

To update and build the filter lists:

```bash
npm run fetch:filters
npm run build:filters
```

To run the project's available test script:

```bash
npm test
```

## Contributing

Contributions are welcome!

You can help improve MoDPI by reviewing the source code, reporting issues, or proposing changes. Please review the existing project structure and guidelines before submitting modifications.

## License

This project is distributed under the MIT License. See the [LICENSE](LICENSE) file for details.

## Project Links

- GitHub Repository: https://github.com/MotionStudioTr/MoDPI
- Releases: https://github.com/MotionStudioTr/MoDPI/releases

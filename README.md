# Casino Game Image Finder

A full-page Chrome/Chromium extension designed to find online casino game thumbnail/image candidates from game names in a CSV file.

## Workflow

1. Upload a CSV.
2. Select the column containing the casino game name.
3. Choose Bing Images or Google Images.
4. Optionally customize the search suffix.
5. Click **Find Images**.
6. The extension searches each game name one by one.
7. Review thumbnail candidates grouped by game.
8. Select one candidate per game.
9. Download:
   - Updated CSV only, or
   - ZIP containing selected images and the updated CSV.

## Default search

For a CSV game called:

    Super Ace

the default query is:

    Super Ace online casino game thumbnail

You can change the suffix to something more specific, such as:

    PG Soft game thumbnail

or:

    Pragmatic Play casino game image

## Output CSV

The original row order is preserved.

Default output columns:

- `Image`
- `Image Source URL`
- `Image Search Status`

Example:

| Game Name | Image | Image Source URL | Image Search Status |
|---|---|---|---|
| Super Ace | super-ace.webp | https://... | Selected |

## Image selection

Search results appear as preview cards. Only one image is selected per game.

You can:

- manually select a thumbnail
- auto-select the first candidate for all games
- clear selections
- filter results
- show selected games only
- show games with no result only

## Download

The ZIP output contains:

    images/
        super-ace.webp
        game-name-2.jpg
        ...

    original-file-with-images.csv

## Important notes

Image search engine markup can change over time. The extension currently includes extraction logic for Bing Images and a generic Google Images fallback.

Some source websites can block direct image downloading. When that happens, the image may still appear in search preview but may not be included in the ZIP.

Always confirm that you have permission to reuse downloaded images and respect the source site's copyright/licensing terms.

## Install

1. Extract the ZIP.
2. Open Chrome:
   `chrome://extensions/`
3. Enable **Developer mode**.
4. Click **Load unpacked**.
5. Select the extracted `casino-game-image-finder` folder.
6. Click the extension icon. It opens as a full browser page.


## Version 1.1: download all when nothing is selected

- If one or more images are selected, the ZIP downloads only those selected images.
- If no image is selected at all, the ZIP automatically downloads every candidate image found for every game.
- In download-all mode, filenames use `game-name-1.jpg`, `game-name-2.jpg`, and so on to avoid filename collisions.
- The exported CSV keeps the same row order and lists all candidate filenames and source URLs for each game, separated by ` | `.

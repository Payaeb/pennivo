// What the person sees when the main process refuses a file path. The main
// process only says which kind of action was refused; the words live here so
// the UI and the tests read the same text.

export type PathRefusalAction = "save" | "use";

export const PATH_REFUSED_SAVE_MESSAGE =
  "Pennivo can't save to this location. Your text is still here. Use Save As to choose a place.";

export const PATH_REFUSED_USE_MESSAGE = "Pennivo can't use this location.";

export function pathRefusalMessage(action: PathRefusalAction): string {
  return action === "save"
    ? PATH_REFUSED_SAVE_MESSAGE
    : PATH_REFUSED_USE_MESSAGE;
}

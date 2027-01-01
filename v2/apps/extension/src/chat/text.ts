// Texts in the chat of VS Code.

/** Text from people, as it is. */
export const plain = (text: string) => text.replace(/\s+/g, ' ').replace(/[\\`*_{}[\]()#+\-.!|<>~&$]/g, '\\$&')

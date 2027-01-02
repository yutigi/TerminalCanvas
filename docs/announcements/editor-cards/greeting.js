// Prints a greeting in the language you ask for: node greeting.js th
const greetings = {
    en: 'Hello',
    th: 'สวัสดี',
    ja: 'こんにちは',
};

function greet(language = 'en') {
    const greeting = greetings[language];
    if (!greeting) throw new Error(`No greeting for "${language}"`);
    return `${greeting}, canvas!`;
}

console.log(greet(process.argv[2]));

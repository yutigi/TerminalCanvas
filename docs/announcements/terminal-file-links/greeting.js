const greetings = {
    en: 'Hello'
};

console.log(greetings[process.argv[2] || 'en']);

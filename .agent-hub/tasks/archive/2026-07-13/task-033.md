# Task 033: Remove Training Range stats UI (Shots, Hits, Kills, Accuracy)

## Assigned To
Worker-1

## Description
Remove the Training Range stats display that shows Shots, Hits, Kills, and Accuracy. The user doesn't want this UI element.

## Steps
1. Find the stats display DOM element in index.html — look for training stats / shots / hits / accuracy elements
2. Remove the DOM elements
3. Remove associated CSS styles from style.css
4. Remove the JS code that updates these stats in modeTraining.js (the update/increment logic)
5. Keep the internal tracking variables if they're used elsewhere, but remove all visual display

## Files
- index.html — stats DOM
- style.css — stats styles
- modeTraining.js — stats update code

## Priority
HIGH

## Dependencies
None
